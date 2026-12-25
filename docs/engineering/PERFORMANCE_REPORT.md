# Performance report

Measured 25 December 2026 on a laptop with the isolated sample app: SQLite, mock exchange, 250 trades with 300 recorded samples each. Use the ratios, not the absolute values. Production runs Postgres on a much slower shared-core VM and has not been measured.

## API

| Request | Before | After | Change |
| --- | --- | --- | --- |
| `GET /api/algos`, 1 client, p50 / p95 / p99 | 117 / 145 / 191 ms | 14 / 15 / 97 ms | p95 down 90% |
| `GET /api/algos`, 10 clients, p95 | 2,138 ms | 524 ms | down 75% |
| `GET /api/algos`, throughput with 10 clients | 7.1 req/s | 21.1 req/s | 3.0x |
| `POST /api/auth/login`, p95 | 37 ms | 20 ms | down 45% |
| `/api/health` during 20 sign-ins, p95 / p99 | 94 / 279 ms | 2.7 / 16 ms | down 97% / 94% |
| `GET /api/auth/session`, 10 clients, p95 | 19 ms | 20 ms | No real change |
| API memory after the run | 355 MB | 219 MB | down 38% |

`/api/algos` was reading 11.8 MB of recorded samples from the database on every poll and discarding them. It now reads each closed trade's rules once per process, and the response skips a second encoding pass.

The first Argon2id version made sign-ins worse (117 ms, and health p95 of 225 ms), because that library blocks Python while hashing. The figures above use `argon2-cffi`, which does not.

## Page load

Phone-sized Chrome, 150 ms latency, about 1.6 Mbit/s, median of three loads.

| Page | LCP before → after | CLS before → after | Transferred before → after |
| --- | --- | --- | --- |
| Sign-in | 4.4 → 2.0 s | 0 → 0 | 964 → 283 KB |
| Dashboard | 5.3 → 2.2 s | 0.105 → 0.002 | 1,438 → 375 KB |
| Algo | 4.0 → 3.4 s | 0.008 → 0 | 1,176 → 511 KB |

The after figures come from a small test server that applies the compression rules in `nginx.conf`. The real nginx image is checked by `deploy/test-nginx.sh` in CI.

| Asset | Before | After |
| --- | --- | --- |
| Main script | 483 KB | 145 KB (Brotli) |
| Main stylesheet | 182 KB | 29 KB (Brotli) |
| Inter Regular and Bold fonts | 269 KB | 58 KB |
| `/api/algos` body | 377 KB | about 16 KB (gzip) |

## Not measured

- Production latency: nothing recorded it before. `/api/metrics` provides it after deployment.
- INP: needs real visitors.
- Production CPU and memory: needs server access.

## Next limit

The Algo page loads the chart library before its first content settles, and `/api/algos` still returns the full history because the page filters it in the browser. Move that page to `GET /api/algos/cycles` at around 2,000 trades.
