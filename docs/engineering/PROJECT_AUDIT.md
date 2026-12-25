# Project audit

Audited 25 December 2026 at `f1dbb64` (branch `fix/mobile-responsive-ui`, PR #58). Final outcomes are in [IMPLEMENTATION_TRACKER.md](IMPLEMENTATION_TRACKER.md).

## Stack and constraints

| Area | What is there |
| --- | --- |
| Frontend | React 18, TypeScript, Vite 6, react-query 5, recharts, gsap, plain CSS |
| API | FastAPI, async SQLAlchemy 2, asyncpg, Alembic (38 revisions), Pydantic 2 |
| Trading workers | `protection_loop` (200 ms), `algo_loop` (500 ms), `portfolio_loop` (60 s) |
| Research | DuckDB, Celery and Redis, on the separate HP server only |
| Trading host | One 1 GB, 2 vCPU shared-core VM: Postgres 17, API (224 MB limit), three workers, nginx, Caddy. No Redis, Celery or DuckDB |
| CI | Ruff, Postgres migrations, pytest, frontend tests and build, Playwright, pip-audit, npm audit, Trivy |

The trading host decides most design choices below. Live stop-loss and take-profit checks share its memory and CPU, so a new always-on service there is a trading risk, not only a cost.

## Baseline

Measured on a laptop against the isolated sample app (SQLite, mock exchange, 250 trades with 300 recorded samples each). These compare before and after; they are not production latencies.

| Measurement | Baseline |
| --- | --- |
| `GET /api/algos`, 1 client | p50 117 ms, p95 145 ms, p99 191 ms, 377 KB |
| `GET /api/algos`, 10 clients | p50 1311 ms, p95 2138 ms, p99 2253 ms, 7 req/s |
| `GET /api/auth/session`, 10 clients | p50 15 ms, p95 19 ms, p99 24 ms |
| `POST /api/auth/login` | p50 35 ms, p95 37 ms |
| `/api/health` while 20 logins run | p95 94 ms, p99 279 ms |
| Algo build, JS + CSS | 1,462 KB raw, sent uncompressed |
| Sign-in page, throttled phone | LCP 4.4 s, CLS 0, 964 KB transferred |
| Algo page | LCP 4.0 s, CLS 0.008, 1,176 KB |
| Dashboard | LCP 5.3 s, CLS 0.105, 1,438 KB |
| Tests | Backend 291 passed, 2 skipped. Frontend 15 passed. Ruff and typecheck clean |
| Dependency advisories | `cryptography` 48.0.1: 3. npm production tree: 2 moderate, 1 high |

Not measured: production p95 and database time (nothing records them), INP (needs real user input), production CPU and memory (needs server access).

## Findings by requirement

Complexity and risk are L (low), M (medium) or H (high).

| ID | Requirement | Status | Evidence and problem | Proposed solution and benefit | Cx / Risk | Depends on | Acceptance and validation |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Redis caching | Not applicable on the trading host | `delta_exchange/client.py` already has in-process TTL caches with single-flight for tickers, books, history and positions. One API process, so a shared cache has no second reader | Keep the in-process caches. Add Redis when a second API replica exists | – | 20 | Existing single-flight tests pass |
| 02 | Debounced search | Not applicable | No input sends a request per keystroke. Strategy and command filters are local; history filters are sent on submit | None | – | – | Code review of every filter input |
| 03 | Lazy-load images | Partially implemented | Avatars are the only images. `Glass.tsx` avatar is lazy; the header avatar in `App.tsx` has no size, fallback or referrer policy | Reuse the shared `Avatar` | L/L | – | Broken avatar shows initials |
| 04 | WebP | Not applicable | The app ships one SVG. PNG files are test snapshots and research charts | None | – | – | `git ls-files` review |
| 05 | Pagination | Partially implemented | `GET /algos` returns every trade ever made on each poll. Other lists have limits | Keep the default response, add an optional limit and a cursor endpoint | M/M | 06 | Stable pages with no gap or duplicate; old clients unaffected |
| 06 | N+1 and wasteful queries | Partially implemented | No N+1 on hot paths. `GET /algos` reads every trade's recorded samples (11.8 MB in the sample data) and discards them. The dashboard loads every trade row to compute totals | Select only what is returned; aggregate in SQL | M/M | – | Same JSON as before; lower p95 |
| 07 | Brotli and gzip | Missing | No compression in `nginx.conf` or `Caddyfile`; hashed assets have no long-lived caching | Compress assets to `.br` and `.gz` at build time; gzip API JSON; exclude sign-in responses | M/L | – | Correct `Content-Encoding`, `Vary` and types |
| 08 | Skeleton loaders | Already implemented | `DataState kind="loading"` in `Workspace.tsx`, with reduced-motion rules | Validate | – | – | Existing UI tests |
| 09 | Optimistic UI | Missing | Renaming a strategy waits for the server. Order, close and mode actions must stay confirmed | Optimistic rename with rollback only | L/L | – | Failed rename restores the old name |
| 10 | Layout shift | Partially implemented | Dashboard CLS 0.105, just over 0.1 | Reserve space for the late block | L/L | – | CLS at or below 0.1 |
| 11 | Responsive layout | Already implemented | PR #58, checked on iPhone 13 in Safari and Chrome | Validate | – | PR #58 | UI suites pass |
| 12 | Empty states | Already implemented | `Empty`, `DataState` and `DataError` separate empty, loading, error, 401 and 403 | Validate | – | – | Existing UI tests |
| 13 | Page transitions | Already implemented | `.fx-pane` transition; disabled under reduced motion | Validate | – | – | CSS review |
| 14 | Argon2id | Missing | `auth_service.py` uses scrypt N=2^14, below current OWASP guidance, and runs on the event loop, so sign-ins stall other requests | Argon2id 19 MiB, t=2, p=1 from the installed `cryptography`; rehash on sign-in; run in a thread, two at a time | M/M | – | Old hashes still work and upgrade |
| 15 | Keys server-side | Partially implemented | `.env` is ignored and untracked; provider keys are encrypted. **When mail is not configured, sign-up and password reset return the one-time code in the response and log it**, which allows account takeover | Return codes only when a development setting is on | L/L | – | Reset without mail returns 503 and no code |
| 16 | RBAC | Already implemented | Every router requires a session; queries filter by `owner_key`; trading modes fail closed | Add a test that lists every route and fails if one is public by accident | L/L | – | Route test |
| 17 | SQL injection | Already implemented | ORM and bound parameters. DuckDB f-strings only insert fixed table names or allow-listed symbols | Add a regression test | L/L | – | Hostile filter values return no foreign rows |
| 18 | Rate limiting | Partially implemented | nginx limits sign-in routes only; no `Retry-After`; AI and email routes are unlimited | Limit AI, email and general API traffic; never limit order, close or stop routes | M/M | – | 429 with `Retry-After`; close route exempt |
| 19 | Cookies, headers, errors | Partially implemented | Bearer token in browser storage, so no CSRF, but script injection could read it. No CSP, HSTS, `nosniff`, frame or referrer policy. A password change leaves other sessions signed in | Add headers and a strict script policy; revoke other sessions. HttpOnly cookies need approval | M/M | – | Headers present; UI works under the policy |
| 20 | Horizontal scaling | Partially implemented | Postgres advisory locks stop double execution. No readiness check. Workers run as PID 1 without a SIGTERM handler, so Docker kills them after 10 s | Readiness route; finish the current tick on SIGTERM | M/M | – | Worker exits cleanly |
| 21 | Job queue | Already implemented for research | Celery has late acknowledgement and time limits. Trading alerts are in-process; an alert is lost if the process dies mid-send | Keep. A durable outbox is a later option | – | 20 | Existing tests |
| 22 | Stateless servers | Already implemented | Sessions, algos and locks are in Postgres; in-process state is cache only | Validate | – | – | Code review |
| 23 | Load balancing | Already implemented | Caddy checks health every 5 s and serves a maintenance page. One API replica fits in memory | Validate | – | – | Config review |
| 24 | Circuit breakers | Partially implemented | Exchange calls pause on 429. AI calls try up to six models at 12 s each even when the provider is down | Breaker on AI calls only. A breaker on exchange calls could block a protective close | L/L | – | Opens, half-opens, closes |
| 25 | Idempotency keys | Partially implemented | The algo engine tags its orders. **Manual order, straddle and close routes have no key, so a repeated request can place a second real order** | User-scoped key with payload fingerprint, stored before the exchange call | M/H | Migration 039 | Repeat returns the first result; changed payload is 409; unknown outcome is never re-sent |
| 26 | Backups | Missing | No backup script or schedule in the repository | Encrypted `pg_dump`, retention, integrity check, isolated restore test | M/L | Server approval | Restore test passes |
| 27 | Structured logging | Partially implemented | JSON formatter drops tracebacks; no request ID, duration or service; workers log plain text | One formatter everywhere, request IDs, redaction | L/L | – | Log tests |
| 28 | OpenTelemetry | Blocked | No collector exists, and the 1 GB host has no room for one | Carry the W3C trace ID in logs now | L/L | Collector | Trace ID appears in logs |
| 29 | Timeouts | Partially implemented | HTTP, SMTP and WebSocket calls have limits. The local Postgres has no connect or command timeout | Set both for the app, not for migrations | L/M | – | Slow query is cancelled |
| 30 | Integration tests | Partially implemented | Large suites exist; nothing covers the gaps above | Add tests with each change | M/L | – | CI passes |
| 31 | Automated rollback | Partially implemented | `release.sh` stops on failure but leaves the new version running, and `:latest` overwrites the old image | Keep the previous images and restore them once if a check fails | M/M | – | Simulated failure restores the old release |
| 32 | p95 monitoring | Missing | No latency data is recorded | In-process histograms by route template, internal `/metrics`, alert rules | M/L | 27 | p95 can be computed from output |

## Other findings

- `cryptography` is capped below the fixed releases.
- React Router 6 has open advisories; the full fix is version 7, a breaking upgrade that needs approval.
- `nginx-unprivileged:1.27` no longer receives updates. Change it in its own release.
- If someone signs up with another person's unverified email, the later sign-up replaces the pending password. Fixing this changes the sign-up flow.
- A secret-pattern scan matched one test file and one old commit. Neither match was opened, so whether they are real is unconfirmed. CI also runs Trivy's secret scan on the source.
