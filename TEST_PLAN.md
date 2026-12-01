# Tests and manual review

Automated HTTP tests run with `npm test` and cover protected owner routes, code batch generation, one-time claims, customer PIN checks, point accounting, pending redemption, cancellation refunds, and invalid inputs. They create an isolated temporary data directory and remove it after completion.

## Browser checklist

| Check | Steps | Expected result | Status |
|---|---|---|---|
| Customer start | Open `/` with no data | Clear code entry and empty reward shelf | Ready for local browser review |
| New customer | Owner generates a code; enter code, email, and 6-digit PIN | Success shows awarded points and new balance | Automated API flow passed |
| Returning customer | Enter another unused code with same email and PIN | Existing balance increases | Automated API flow passed |
| Wrong PIN / used code | Reuse a code or use wrong PIN for an existing email | Claim rejected and points unchanged | Automated API flow passed |
| Private balance | Check balance with the correct account PIN, then with a wrong PIN | Correct PIN returns only that account’s points; wrong PIN is rejected | Automated API flow passed |
| Typed code formatting | Type a code in lowercase without hyphens | Input is uppercased and grouped in fours | UI formatter included; verify in browser |
| Reward catalogue | Owner adds a reward, then customer clicks “See rewards” | Active reward and point cost appear | Automated API endpoint passed |
| Redeem and cancel | Redeem with valid PIN; cancel request in owner dashboard | Request appears pending; cancellation refunds points once | Automated API flow passed |
| Fulfil request | Mark a pending request fulfilled | Status closes without refund | Automated API flow passed |
| Campaign CSV | Generate a batch in owner dashboard | CSV downloads with distinct code, campaign, and points columns; formula-like campaign names are neutralized | CSV escaping code path and static guard passed; verify downloaded file in browser |
| Owner access | Open `/owner` without valid credentials | Browser prompts for credentials; API responds 401 | Automated API route passed |
| Mobile layout | Open both pages at a narrow viewport | Forms and reward cards fit without horizontal overflow | CSS responsive rules included; verify in browser |

## Automated result

`npm test`: 6 tests passed. Run after changes with Node.js 20+.
