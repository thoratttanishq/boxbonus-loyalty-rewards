# BoxBonus — Customer Loyalty Rewards

BoxBonus is a small loyalty rewards app for a factory that sells boxed products. The owner creates campaigns and single-use codes, then inserts one code into each box. Customers enter a code, email address, and PIN to collect points. They can request rewards with their points; the owner tracks requests and marks them fulfilled or cancelled (cancellation refunds the points).

## Run locally

Requirements: Node.js 20 or newer. The app uses only Node's built-in modules.

```sh
cp .env.example .env
```

Set a private `ADMIN_PASSWORD` in `.env`, then run:

```sh
npm start
```

Open <http://localhost:3000> for customers and <http://localhost:3000/owner> for the owner dashboard. The browser will prompt for HTTP Basic credentials; use username `owner` and the configured `ADMIN_PASSWORD`. `PORT` and `DATA_DIR` can be changed. Keep `DATA_DIR` on persistent storage and back it up.

Run automated checks with `npm test`. GitHub Actions runs the suite on pushes to `main` and pull requests targeting `main`.

## First use

1. Sign in to `/owner` and create a code batch for a product/campaign.
2. Save the downloaded CSV securely and put a distinct code inside each corresponding box. Each generated code is displayed only once; lost batches cannot be recovered from the app.
3. Add rewards with their point cost.
4. Customers visit `/`, enter their code, email, and a 6–12 digit PIN. They use the same email and PIN when claiming later boxes or requesting a reward. They can use the same credentials to check their points balance.
5. Review pending requests in the dashboard. Fulfill them, or cancel them to refund the points.

## Security and operational scope

The server stores code hashes and scrypt PIN hashes, never raw codes or PINs. Codes use cryptographically random characters, are accepted once, and claim attempts are rate limited by IP. Owner routes require HTTP Basic authentication. Serve the app behind HTTPS, set a long random password, restrict dashboard access, back up the data directory, and handle printed code batches as sensitive inventory. This is an educational single-process prototype; see [ASSUMPTIONS.md](ASSUMPTIONS.md) for its limits and decisions.

## Deployment

No public deployment is configured. Use a persistent Node.js host with HTTPS and a persistent writable disk. A multi-instance or high-volume production service should move records to a transactional database and add a managed customer sign-in/recovery flow.
