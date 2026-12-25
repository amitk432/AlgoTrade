# Implementation plan

Based on [PROJECT_AUDIT.md](PROJECT_AUDIT.md). Each batch can be reverted on its own.

## Order of work

| Batch | Priority | Work | IDs | Depends on |
| --- | --- | --- | --- | --- |
| A | P0 | Stop returning one-time codes; idempotent manual orders (migration 039) | 15, 25 | – |
| B | P0 | Encrypted backup and isolated restore test | 26 | – |
| C | P1 | Argon2id with rehash; revoke other sessions on password change; dependency fix | 14, 19 | A |
| D | P1 | Request IDs, JSON logs, latency histograms, readiness, database timeouts, clean shutdown | 20, 27, 28, 29, 32 | – |
| E | P1 | Lighter `/algos` and dashboard queries; cursor pagination | 05, 06 | – |
| F | P1 | Compression, asset caching, security headers, wider rate limits | 07, 18, 19 | – |
| G | P1 | Automatic rollback in `release.sh` | 31 | D (readiness) |
| H | P2 | AI circuit breaker, header avatar, dashboard layout shift, optimistic rename | 03, 09, 10, 24 | – |
| I | P2 | Route authorization and injection regression tests | 16, 17, 30 | A–H |
| J | P3 | Validation, reports and runbooks | all | A–I |

## Safe to do now

Everything in A–J is repository work. Migration 039 only adds a table, so the previous release still runs against the new schema.

## Needs approval

| Item | Why |
| --- | --- |
| Merge, deploy, and run migration 039 in production | Production change |
| Install the backup schedule and an off-host copy | Server change and storage choice |
| HttpOnly session cookies | Changes sign-in for every client and adds CSRF handling |
| React Router 7 | Breaking upgrade |
| OpenTelemetry collector, Prometheus or a second API replica | New infrastructure; does not fit on the 1 GB host |

## Rules that protect trading

- No limiter, breaker or idempotency failure may block a reduce-only close.
- No new process on the trading host.
- Database timeouts apply to the app, not to migrations.
- Workers finish the current tick before stopping.
