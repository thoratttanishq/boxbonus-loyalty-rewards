# Architecture

## Stack choice

Node.js 20+ built-in HTTP, crypto, filesystem, and test modules with vanilla HTML/CSS/JavaScript. The dependency-free stack is easy to run and inspect for an educational prototype. JSON on persistent disk keeps data legible, but is only safe for one server process and modest traffic.

## Data model

`data/rewards.json` contains:

- `campaigns`: campaign ID, label, points per box, creation time, and claim count.
- `codes`: SHA-256 code hash, campaign ID, point value, creation/claim times, and customer ID after claim. Raw codes are only returned to the owner at creation time.
- `customers`: UUID, normalized email lookup key, display email, random PIN salt, scrypt PIN hash, point balance, and creation time.
- `claimEvents`: append-only record of points awarded, campaign, customer, and time.
- `rewards`: UUID, name, description, point cost, active flag, and creation time.
- `redemptions`: customer/reward snapshot, reserved point amount, status, request time, and close time.

## Main flows

```mermaid
flowchart LR
  O[Owner browser] -->|Basic auth| A[Node HTTP app]
  A -->|Create batch, show raw CSV once| O
  A -->|Store SHA-256 code hashes| DB[(rewards.json)]
  F[Factory packing line] -->|Insert one printed code per box| P[Product box]
  P -->|Customer enters code, email, PIN| C[Customer browser]
  C -->|Claim request| A
  A -->|Verify unused code, PIN, award points| DB
  C -->|Browse rewards, request redemption| A
  A -->|Reserve points, pending request| DB
  O -->|Fulfil or cancel/refund| A
```

## Fraud controls

Codes contain 12 random characters from an alphabet that avoids visually ambiguous characters. Only a hash is stored. A successful claim marks the code and awards points during one synchronous update; duplicate attempts do not award again. Failed claim attempts are throttled per IP. Account PINs are scrypt hashes with random salts. Admin API routes require the configured owner password and are hidden from public customer routes.

## API

- `GET /api/rewards`: active rewards, no customer data.
- `POST /api/customer/balance`: authenticates email/PIN and returns the balance plus recent redemption statuses for that customer only.
- `POST /api/claim`: validates and consumes a box code; creates or authenticates the customer account; credits points.
- `POST /api/customer/redeem`: authenticates email/PIN, reserves points, creates a pending redemption.
- `GET /api/owner/summary`: protected counts, campaigns, rewards, and redemption queue.
- `POST /api/owner/campaigns`: protected campaign and code-batch generation.
- `POST /api/owner/rewards`: protected catalogue entry creation.
- `PATCH /api/owner/rewards/:id`: protected archive/restore.
- `PATCH /api/owner/redemptions/:id`: protected fulfillment/cancellation; cancellation refunds once.

## Known limits

JSON file updates are synchronous and are not a transaction across multiple server processes. Basic auth requires HTTPS to protect credentials in transit. In-memory rate limiting resets on restart and is not shared across instances. Code distribution and physical product authenticity remain factory controls. A production deployment should use a database transaction for single-use claims and redemptions, managed identity with recovery, rate limiting at an edge, audit logs, encrypted backups, and a secure code-printing pipeline.
