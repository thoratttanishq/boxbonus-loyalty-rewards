'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = __dirname;
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) { for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line); if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(?:"([\s\S]*)"|'([\s\S]*)')$/, (_, doubleQuoted, singleQuoted) => doubleQuoted ?? singleQuoted); } }
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const dbFile = path.join(dataDir, 'rewards.json');
const port = Number(process.env.PORT || 3000);
const adminPassword = process.env.ADMIN_PASSWORD || '';
const failedClaims = new Map();
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(dbFile)) fs.writeFileSync(dbFile, JSON.stringify({ campaigns: [], codes: [], customers: [], rewards: [], redemptions: [] }, null, 2));
const read = () => JSON.parse(fs.readFileSync(dbFile, 'utf8'));
const write = db => { const tempFile = `${dbFile}.${process.pid}.tmp`; fs.writeFileSync(tempFile, JSON.stringify(db, null, 2), { mode: 0o600 }); fs.renameSync(tempFile, dbFile); };
const json = (res, status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }); res.end(JSON.stringify(body)); };
const clean = (value, max = 100) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
const emailKey = value => clean(value, 254).toLowerCase();
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const safeEqual = (a, b) => { const aa = Buffer.from(String(a)); const bb = Buffer.from(String(b)); return aa.length === bb.length && crypto.timingSafeEqual(aa, bb); };
const isAdmin = req => {
  if (!adminPassword) return false;
  const match = /^Basic\s+(.+)$/i.exec(req.headers.authorization || '');
  if (!match) return false;
  let decoded; try { decoded = Buffer.from(match[1], 'base64').toString(); } catch { return false; }
  const split = decoded.indexOf(':');
  return split >= 0 && decoded.slice(0, split) === 'owner' && safeEqual(decoded.slice(split + 1), adminPassword);
};
const adminOnly = (req, res) => {
  if (isAdmin(req)) return true;
  json(res, 401, { error: 'Owner sign-in required.' }, { 'www-authenticate': 'Basic realm="Rewards owner", charset="UTF-8"' });
  return false;
};
function body(req, res, callback) {
  let raw = ''; req.on('data', chunk => { raw += chunk; if (raw.length > 100_000) req.destroy(); });
  req.on('end', () => { try { callback(JSON.parse(raw || '{}')); } catch { json(res, 400, { error: 'Send valid JSON.' }); } });
}
const publicReward = r => ({ id: r.id, name: r.name, description: r.description, cost: r.cost, active: r.active });
const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() { let value = ''; for (let i = 0; i < 12; i++) value += codeAlphabet[crypto.randomInt(codeAlphabet.length)]; return value.match(/.{1,4}/g).join('-'); }
function rateLimited(ip) { const now = Date.now(); const events = (failedClaims.get(ip) || []).filter(time => now - time < 60_000); failedClaims.set(ip, events); return events.length >= 12; }
function noteFailedAttempt(ip) { const now = Date.now(); const events = (failedClaims.get(ip) || []).filter(time => now - time < 60_000); events.push(now); failedClaims.set(ip, events); }
function customerAuth(customer, pin) { if (!customer || !/^\d{6,12}$/.test(String(pin || ''))) return false; return safeEqual(crypto.scryptSync(String(pin), customer.pinSalt, 32).toString('hex'), customer.pinHash); }
function sendFile(req, res, pathname) {
  const files = { '/': 'index.html', '/owner': 'owner.html', '/app.js': 'app.js', '/owner.js': 'owner.js', '/style.css': 'style.css' };
  const name = files[pathname]; if (!name) return false;
  const file = path.join(root, 'public', name); res.writeHead(200, { 'content-type': name.endsWith('.js') ? 'text/javascript; charset=utf-8' : name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' }); fs.createReadStream(file).pipe(res); return true;
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'GET' && url.pathname === '/api/rewards') return json(res, 200, read().rewards.filter(r => r.active).map(publicReward));
  if (req.method === 'POST' && url.pathname === '/api/customer/balance') return body(req, res, input => {
    const db = read(); const customer = db.customers.find(row => row.emailKey === emailKey(input.email));
    if (!customerAuth(customer, input.pin)) return json(res, 401, { error: 'Check your email and PIN.' });
    const recent = db.redemptions.filter(item => item.customerId === customer.id).slice(-5).reverse().map(({ rewardName, points, status, requestedAt }) => ({ rewardName, points, status, requestedAt }));
    return json(res, 200, { points: customer.points, recentRedemptions: recent });
  });
  if (req.method === 'POST' && url.pathname === '/api/claim') return body(req, res, input => {
    const ip = req.socket.remoteAddress || 'unknown'; if (rateLimited(ip)) return json(res, 429, { error: 'Too many attempts. Wait one minute and try again.' });
    const code = clean(input.code, 20).toUpperCase(); const email = emailKey(input.email); const pin = String(input.pin || '');
    if (!validEmail(email) || !/^\d{6,12}$/.test(pin) || !/^[A-Z2-9-]{14}$/.test(code)) return json(res, 400, { error: 'Enter a valid email, 12-character box code, and 6–12 digit PIN.' });
    const db = read(); const record = db.codes.find(row => row.hash === hash(code));
    if (!record || record.claimedAt) { noteFailedAttempt(ip); return json(res, 400, { error: 'That code is invalid or has already been used.' }); }
    let customer = db.customers.find(row => row.emailKey === email);
    if (customer && !customerAuth(customer, pin)) { noteFailedAttempt(ip); return json(res, 401, { error: 'That email already has an account. Check your PIN.' }); }
    if (!customer) { const pinSalt = crypto.randomBytes(16).toString('hex'); customer = { id: crypto.randomUUID(), emailKey: email, email, pinSalt, pinHash: crypto.scryptSync(pin, pinSalt, 32).toString('hex'), points: 0, createdAt: new Date().toISOString() }; db.customers.push(customer); }
    const now = new Date().toISOString(); record.claimedAt = now; record.customerId = customer.id; const campaign = db.campaigns.find(c => c.id === record.campaignId); if (campaign) campaign.claimedCount++;
    customer.points += record.points; db.claimEvents = db.claimEvents || []; db.claimEvents.push({ id: crypto.randomUUID(), customerId: customer.id, campaignId: record.campaignId, points: record.points, claimedAt: now }); write(db);
    return json(res, 201, { message: `${record.points} points added.`, points: customer.points });
  });
  if (req.method === 'POST' && url.pathname === '/api/customer/redeem') return body(req, res, input => {
    const email = emailKey(input.email); const db = read(); const customer = db.customers.find(row => row.emailKey === email);
    if (!customerAuth(customer, input.pin)) return json(res, 401, { error: 'Check your email and PIN.' });
    const reward = db.rewards.find(row => row.id === input.rewardId && row.active);
    if (!reward) return json(res, 404, { error: 'That reward is no longer available.' });
    if (customer.points < reward.cost) return json(res, 400, { error: 'You need more points for this reward.' });
    customer.points -= reward.cost;
    const redemption = { id: crypto.randomUUID(), customerId: customer.id, rewardId: reward.id, rewardName: reward.name, points: reward.cost, status: 'pending', requestedAt: new Date().toISOString() };
    db.redemptions.push(redemption); write(db); return json(res, 201, { message: 'Reward requested. The owner will contact you.', points: customer.points });
  });
  if (url.pathname.startsWith('/api/owner/')) {
    if (!adminOnly(req, res)) return;
    if (req.method === 'GET' && url.pathname === '/api/owner/summary') {
      const db = read(); return json(res, 200, { campaigns: db.campaigns.map(campaign => ({ ...campaign, totalCodes: db.codes.filter(code => code.campaignId === campaign.id).length, unclaimedCodes: db.codes.filter(code => code.campaignId === campaign.id && !code.claimedAt).length })), rewards: db.rewards, redemptions: db.redemptions.map(r => ({ ...r, email: db.customers.find(c => c.id === r.customerId)?.email || 'unknown' })), metrics: { customers: db.customers.length, codes: db.codes.length, claimed: db.codes.filter(c => c.claimedAt).length, pointsOutstanding: db.customers.reduce((sum, c) => sum + c.points, 0), pendingRedemptions: db.redemptions.filter(r => r.status === 'pending').length } });
    }
    if (req.method === 'POST' && url.pathname === '/api/owner/campaigns') return body(req, res, input => {
      const name = clean(input.name, 80); const points = Number(input.points); const count = Number(input.count);
      if (!name || !Number.isInteger(points) || points < 1 || points > 100_000 || !Number.isInteger(count) || count < 1 || count > 500) return json(res, 400, { error: 'Enter a campaign name, 1–100000 points, and 1–500 codes.' });
      const db = read(); const campaign = { id: crypto.randomUUID(), name, points, createdAt: new Date().toISOString(), claimedCount: 0 }; const codes = [];
      for (let i = 0; i < count; i++) { let code; do { code = newCode(); } while (db.codes.some(row => row.hash === hash(code))); db.codes.push({ hash: hash(code), campaignId: campaign.id, points, createdAt: campaign.createdAt, claimedAt: null, customerId: null }); codes.push(code); }
      db.campaigns.push(campaign); write(db); return json(res, 201, { campaign, codes });
    });
    if (req.method === 'POST' && url.pathname === '/api/owner/rewards') return body(req, res, input => {
      const name = clean(input.name, 80); const description = clean(input.description, 240); const cost = Number(input.cost);
      if (!name || !Number.isInteger(cost) || cost < 1 || cost > 1_000_000) return json(res, 400, { error: 'Enter a reward name and a whole-number cost above zero.' });
      const reward = { id: crypto.randomUUID(), name, description, cost, active: true, createdAt: new Date().toISOString() }; const db = read(); db.rewards.push(reward); write(db); return json(res, 201, publicReward(reward));
    });
    if (req.method === 'PATCH' && url.pathname.startsWith('/api/owner/rewards/')) return body(req, res, input => {
      const db = read(); const reward = db.rewards.find(r => r.id === url.pathname.split('/').pop()); if (!reward) return json(res, 404, { error: 'Reward not found.' });
      reward.active = input.active === true; write(db); return json(res, 200, publicReward(reward));
    });
    if (req.method === 'PATCH' && url.pathname.startsWith('/api/owner/redemptions/')) return body(req, res, input => {
      const db = read(); const redemption = db.redemptions.find(r => r.id === url.pathname.split('/').pop()); if (!redemption) return json(res, 404, { error: 'Redemption not found.' });
      if (redemption.status !== 'pending') return json(res, 409, { error: 'This redemption is already closed.' });
      if (!['fulfilled', 'cancelled'].includes(input.status)) return json(res, 400, { error: 'Choose fulfilled or cancelled.' });
      redemption.status = input.status; redemption.closedAt = new Date().toISOString(); if (input.status === 'cancelled') { const customer = db.customers.find(c => c.id === redemption.customerId); if (customer) customer.points += redemption.points; }
      write(db); return json(res, 200, redemption);
    });
    return json(res, 404, { error: 'Owner route not found.' });
  }
  if (req.method === 'GET' && sendFile(req, res, url.pathname)) return;
  return json(res, 404, { error: 'Not found.' });
});
server.listen(port, () => console.log(`BoxBonus listening at http://localhost:${port}`));
