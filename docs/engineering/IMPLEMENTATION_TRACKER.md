# Implementation tracker

Branch `feat/production-readiness`, stacked on PR #58. Updated 25 December 2026. Plan: [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).

Verified means tested here. Implemented means the code is done but part of the check needs CI or a server.

| ID | Requirement | Status | Files, tests and decisions |
| --- | --- | --- | --- |
| 01 | Redis caching | Not applicable | One API process already caches in memory with single-flight. Redis stays on the research server |
| 02 | Debounced search | Not applicable | No input sends a request per keystroke |
| 03 | Lazy-load images | Implemented | Header avatar has a size, a fallback and no referrer (`App.tsx`). Typecheck and UI suites pass |
| 04 | WebP | Not applicable | The app ships no raster images |
| 05 | Pagination | Partial | `GET /api/algos/cycles` added, up to 200 rows by cursor. `test_cycle_pages.py`. The Algo page still loads full history because it filters in the browser |
| 06 | N+1 and heavy queries | Verified | `/algos` skips recorded samples; dashboard totals run in SQL. p95 145 → 15 ms |
| 07 | Brotli and gzip | Implemented | Assets compressed at build time, API gzip in `nginx.conf`. Real nginx check runs in CI only |
| 08 | Skeleton loaders | Already satisfied | `DataState` in `Workspace.tsx` |
| 09 | Optimistic UI | Not applicable | Built for renaming, then reverted: an existing test showed a quick reload lost the rename. Every other action moves money or changes permissions |
| 10 | Layout shift | Verified | Dashboard CLS 0.105 → 0.002 (`glass.css`) |
| 11 | Responsive layouts | Already satisfied | PR #58. UI suites pass |
| 12 | Empty states | Already satisfied | `Empty`, `DataState`, `DataError` |
| 13 | Page transitions | Already satisfied | `.fx-pane`, off under reduced motion |
| 14 | Argon2id | Verified | `auth_service.py`, `test_password_and_otp.py`. New dependency `argon2-cffi` |
| 15 | Keys server-side | Verified | One-time codes no longer returned or logged. Two old secret-pattern matches still need a look |
| 16 | RBAC | Verified | `test_route_access.py` checks every route |
| 17 | SQL injection | Verified | Code review and `test_cycle_pages.py` |
| 18 | Rate limiting | Implemented | `nginx.conf`: AI, email and general limits, `Retry-After`, closes exempt. Checked in CI only |
| 19 | Cookies and headers | Partial | Headers and CSP added; the UI ran under the CSP with no violations. HttpOnly cookies need approval |
| 20 | Horizontal scaling | Verified | `/api/ready`; all three workers exited cleanly within 1 s of SIGTERM |
| 21 | Job queue | Already satisfied | Celery on the research server. The API now finishes sending alerts before it stops |
| 22 | Stateless servers | Already satisfied | State is in Postgres |
| 23 | Load balancing | Already satisfied | Caddy health checks |
| 24 | Circuit breakers | Verified | AI calls only (`circuit_breaker.py`), tested in `test_route_access.py` |
| 25 | Idempotency keys | Verified | `idempotency.py`, migration 039, `test_idempotency.py` including the HTTP route. Tested on SQLite; Postgres in CI |
| 26 | Backups | Implemented | `deploy/backup.sh`, `deploy/restore-test.sh`. Tried with a stand-in for Docker; real rehearsal in CI. **Not installed on any server** |
| 27 | Structured logging | Verified | `logging.py`, `observability.py`, `test_observability.py` |
| 28 | OpenTelemetry | Blocked | No collector and no memory for one. Trace IDs from `traceparent` appear in logs |
| 29 | Timeouts | Implemented | Postgres connect 10 s, query 60 s; not applied to migrations. Not tested against a slow Postgres |
| 30 | Integration tests | Verified | Backend tests 291 → 436 |
| 31 | Automated rollback | Verified | `release.sh`, five failure cases simulated with a stand-in for Docker |
| 32 | p95 monitoring | Implemented | `/api/metrics` and `/metrics`. Nothing collects them or sends alerts yet |

## To resume

1. Open the pull request so CI runs the Postgres migration, nginx, and backup and restore checks.
2. After approval: merge, deploy, install the backup schedule, add an uptime monitor.
3. Decisions for later: HttpOnly cookies, React Router 7, a newer nginx image.
