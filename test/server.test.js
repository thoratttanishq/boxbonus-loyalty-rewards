'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
let child, base, temp, admin;
const password = 'test-owner-password';
before(async () => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'boxbonus-test-'));
  const probe = createServer(); const port = await new Promise(resolve => probe.listen(0, '127.0.0.1', () => { const n = probe.address().port; probe.close(() => resolve(n)); }));
  base = `http://127.0.0.1:${port}`; admin = `Basic ${Buffer.from(`owner:${password}`).toString('base64')}`;
  child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(port), DATA_DIR: temp, ADMIN_PASSWORD: password }, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`${base}/api/rewards`)).ok) return; } catch {} await new Promise(resolve => setTimeout(resolve, 50)); }
  throw new Error('Rewards server did not start');
});
after(() => { child?.kill(); if (temp) fs.rmSync(temp, { recursive: true, force: true }); });
const owner = (url, options = {}) => fetch(`${base}${url}`, { ...options, headers: { authorization: admin, 'content-type': 'application/json', ...(options.headers || {}) } });
const post = (url, payload) => fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
async function batch(name = 'Spring cereal') { const response = await owner('/api/owner/campaigns', { method: 'POST', body: JSON.stringify({ name, points: 100, count: 2 }) }); assert.equal(response.status, 201); return response.json(); }
test('owner dashboard requires credentials and exposes operational summary', async () => {
  assert.equal((await fetch(`${base}/api/owner/summary`)).status, 401);
  assert.equal((await fetch(`${base}/api/owner/summary`, { headers: { authorization: `Basic ${Buffer.from(`guest:${password}`).toString('base64')}` } })).status, 401);
  assert.equal((await owner('/api/owner/summary')).status, 200);
});
test('owner generates high-entropy single-use codes and public pages load', async () => {
  const result = await batch(); assert.equal(result.codes.length, 2); assert.match(result.codes[0], /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/); assert.notEqual(result.codes[0], result.codes[1]);
  assert.match(await (await fetch(`${base}/`)).text(), /Good things/); assert.match(await (await fetch(`${base}/owner`)).text(), /Factory owner/);
  assert.deepEqual(await (await fetch(`${base}/api/rewards`)).json(), []);
  assert.match(await (await fetch(`${base}/owner.js`)).text(), /csvCell = value =>.*\[=\+@-\]/);
});
test('code claim credits points once and binds account to a PIN', async () => {
  const result = await batch('Claim campaign'); const payload = { email: 'Ada@example.com', pin: '246810', code: result.codes[0] };
  const first = await post('/api/claim', payload); assert.equal(first.status, 201); assert.equal((await first.json()).points, 100);
  assert.equal((await post('/api/claim', payload)).status, 400);
  const wrongPin = await post('/api/claim', { ...payload, code: result.codes[1], pin: '000000' }); assert.equal(wrongPin.status, 401);
  const second = await post('/api/claim', { ...payload, code: result.codes[1].toLowerCase() }); assert.equal(second.status, 201); assert.equal((await second.json()).points, 200);
  const balance = await post('/api/customer/balance', { email: 'ADA@example.com', pin: '246810' }); assert.equal(balance.status, 200); assert.equal((await balance.json()).points, 200);
  assert.equal((await post('/api/customer/balance', { email: 'ada@example.com', pin: '000000' })).status, 401);
  const summary = await (await owner('/api/owner/summary')).json(); assert.equal(summary.metrics.customers, 1); assert.equal(summary.metrics.claimed, 2); assert.equal(summary.campaigns.find(c => c.id === result.campaign.id).claimedCount, 2); assert.equal(summary.campaigns.find(c => c.id === result.campaign.id).unclaimedCodes, 0);
  const store = JSON.parse(fs.readFileSync(path.join(temp, 'rewards.json'), 'utf8')); assert.deepEqual(fs.readdirSync(temp), ['rewards.json']); assert.equal(store.customers[0].pin, undefined); assert.notEqual(store.customers[0].pinHash, '246810'); assert.equal(store.codes[0].hash.length, 64);
});
test('reward redemption reserves points; owner cancellation refunds once', async () => {
  const result = await batch('Reward campaign'); await post('/api/claim', { email: 'mira@example.com', pin: '135790', code: result.codes[0] });
  const made = await owner('/api/owner/rewards', { method: 'POST', body: JSON.stringify({ name: 'Free shipping', description: 'On one order', cost: 80 }) }); assert.equal(made.status, 201); const reward = await made.json();
  assert.deepEqual(await (await fetch(`${base}/api/rewards`)).json(), [reward]);
  const redeem = await post('/api/customer/redeem', { email: 'mira@example.com', pin: '135790', rewardId: reward.id }); assert.equal(redeem.status, 201); assert.equal((await redeem.json()).points, 20);
  const summary = await (await owner('/api/owner/summary')).json(); const item = summary.redemptions[0]; assert.equal(item.status, 'pending'); assert.equal(item.email, 'mira@example.com');
  const cancelled = await owner(`/api/owner/redemptions/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) }); assert.equal(cancelled.status, 200);
  const after = await post('/api/customer/redeem', { email: 'mira@example.com', pin: '135790', rewardId: reward.id }); assert.equal(after.status, 201); assert.equal((await after.json()).points, 20);
  assert.equal((await owner(`/api/owner/redemptions/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) })).status, 409);
});
test('owner can fulfill requests and archive rewards without changing reserved points', async () => {
  const result = await batch('Fulfillment campaign');
  await post('/api/claim', { email: 'lee@example.com', pin: '864209', code: result.codes[0] });
  const made = await owner('/api/owner/rewards', { method: 'POST', body: JSON.stringify({ name: 'Sample box', description: 'One sample product', cost: 25 }) });
  const reward = await made.json();
  const redemption = await post('/api/customer/redeem', { email: 'lee@example.com', pin: '864209', rewardId: reward.id });
  assert.equal((await redemption.json()).points, 75);
  const summary = await (await owner('/api/owner/summary')).json(); const item = summary.redemptions.find(row => row.email === 'lee@example.com');
  assert.equal((await owner(`/api/owner/redemptions/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'fulfilled' }) })).status, 200);
  assert.equal((await owner(`/api/owner/redemptions/${item.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }) })).status, 409);
  assert.equal((await (await post('/api/customer/balance', { email: 'lee@example.com', pin: '864209' })).json()).points, 75);
  assert.equal((await owner(`/api/owner/rewards/${reward.id}`, { method: 'PATCH', body: JSON.stringify({ active: false }) })).status, 200);
  assert.deepEqual(await (await fetch(`${base}/api/rewards`)).json(), []);
  assert.match(await (await fetch(`${base}/owner.js`)).text(), /csvCell = value =>.*\[=\+@-\]/);
});
test('invalid reward requests and campaign sizes are rejected', async () => {
  assert.equal((await owner('/api/owner/campaigns', { method: 'POST', body: JSON.stringify({ name: 'No', points: 0, count: 501 }) })).status, 400);
  assert.equal((await owner('/api/owner/rewards', { method: 'POST', body: JSON.stringify({ name: '', cost: 0 }) })).status, 400);
  assert.equal((await post('/api/claim', { email: 'bad', pin: '123', code: 'not-a-code' })).status, 400);
});
