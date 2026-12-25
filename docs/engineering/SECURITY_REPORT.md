# Security report

## Fixed

| Severity | Problem | Fix |
| --- | --- | --- |
| Critical if mail settings are ever missing | Password reset returned the one-time code to whoever asked, and logged it | Codes are returned only with `DEV_EMAIL_OTP=true`; otherwise the request fails with 503. Codes are never logged |
| High | A repeated order request could place a second real order | `Idempotency-Key` on order, straddle and close routes |
| High | A 5xx from Delta was treated as a rejected API key, which paused balance protection for that account for 5 minutes, and as a definite order refusal | 5xx is now an unknown outcome: protection retries after 10 s and the engine looks the order up |
| Medium | Passwords used scrypt below current guidance | Argon2id, 19 MiB, 2 passes. Old hashes keep working and upgrade at the next sign-in |
| Medium | Changing a password left other devices signed in | All other sessions are revoked |
| Medium | No browser security headers | CSP without inline scripts, HSTS, `nosniff`, frame denial, referrer and permissions policies |
| Medium | AI, email and password-check routes had no rate limit | 10 per minute per address. General API limit of 20 per second |
| Low | Sign-in was faster for unknown emails | Same hashing work either way |
| Low | Logs could contain tokens or passwords | Redaction in every log line and traceback |
| Low | `cryptography` had three advisories | Updated to 50.x; `pip-audit` reports none |

## Checked and sound

- All API routes refuse anonymous callers except a short, explicit list. `test_route_access.py` fails if a new route is left open.
- Queries filter by account owner. Trading modes fail closed.
- SQL uses the ORM or bound parameters. DuckDB statements built from strings only insert fixed table names or allow-listed symbols.
- `.env` is ignored by Git and untracked. Provider keys are encrypted in the database.

## Remaining risks

| Risk | Why it remains |
| --- | --- |
| Session token is in browser storage | HttpOnly cookies change sign-in and need CSRF protection. Needs approval. The new CSP reduces the exposure |
| Sign-up, verification and code requests reveal whether an email has an account | Hiding this changes the sign-up messages |
| Someone can sign up with another person's unverified email and replace the pending password | Needs a change to the sign-up flow |
| React Router advisories (1 moderate, 1 high) | Fixed only in version 7, a breaking upgrade |
| `/docs` and `/openapi.json` are public | They describe the API but give no access. Left as is |
| Backups are encrypted but not signed | Keep the checksum with the off-host copy |
| Secret-pattern matches in one test file and one old commit | The matches were not opened, so this is unconfirmed. Review them |
