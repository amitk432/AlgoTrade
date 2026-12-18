# XM / MT5 implementation report

**Date:** 2026-12-18. **Status:** Offline MVP implemented and fixture-verified, then deployed on the existing HP and Oracle servers with the owner’s authorization. The fresh-install feature flag remains disabled by default; both deployed release overlays explicitly enable it. Real Windows/XM connectivity and broker accuracy verification remain pending.

## Architecture and changed files

- `backend/app/mt5_research/catalog.py`: DuckDB Parquet writer/reader, bounded trusted import, UTC coverage and quality checks, atomic publication, SHA256 dataset/partition pin, owner-specific catalog. `engine.py`: independent Decimal candle simulator and metrics.
- `tools/mt5_agent/collect.py`, `requirements.txt`: separate Windows-only native terminal connector, identity verification, exact symbol discovery, specs and bounded historical export. Official package is absent from Linux backend dependencies. Windows package pinned to 5.0.6231; actual installation remains to be validated on the target terminal.
- `backend/scripts/mt5_import.py`: trusted import and synthetic fixture creation.
- `backend/app/routes/mt5_route.py`, `app/main.py`, `app/core/config.py`: authenticated feature/status/catalog/templates/run/jobs/saved routes and limits.
- `backend/app/workers/mt5_tasks.py`, `worker.py`: isolated Celery queue, Redis admission and transient job states, bounded job and result size, successful results saved to existing PostgreSQL schema.
- `backend/app/repositories/backtest_repository.py`: restrict existing shared Delta listing/read/update/delete paths to non-MT5 records. MT5 access is owner-scoped. Alembic head 032 and existing table schema are sufficient; no migration.
- `frontend/src/App.tsx`, `pages/Backtesting.tsx`, `components/backtesting/Mt5Backtest.tsx`, `design/pages/mt5.css`: integrated fourth tab, deep link, navigation and command palette, responsive Warm Glass forms, dataset quality, job state, equity, native MT5 trade ledger, saved runs and CSV export using existing formula-safe utility. Balance masking uses the existing hook. The disabled tab is visible with an explanatory notice; dataset/run requests are disabled and existing tabs do not request MT5 data.
- `deploy/mt5.compose.yml`, `.env.example`, `.gitignore`: opt-in local deployment, separate MT5 worker, resource limits and private data directories. Existing HP untracked override and workflow, OCI configuration and other user changes preserved.
- `backend/tests/unit/test_mt5_research.py`, `automation-testing/tests/backtesting/mt5-backtesting.spec.ts`, `automation-testing/Makefile`: fixture, oracle, auth/IDOR, API-worker-persistence and browser regression coverage.
- `PRD.md`, `README.md`, `CHANGELOG.md`, `docs/README.md`, `docs/mt5/`: copied original specifications, implementation plan, actual API/local runbook and release evidence. The original `mt5_integration_pack/` was retained.

## Requirements traceability

| Requirement | Implementation and verification | Outstanding acceptance |
|---|---|---|
| FR-11.1 Native Windows connector | Doctor, symbols, spec and bar CLI implemented. Mock identity mismatch/shutdown, UTC chunk retry/inclusive-end filtering, export/import and mutation isolation tests pass. | Actual Windows wheel and intended XM terminal identity, full acquisition mock edge matrix, real permitted sample export. |
| FR-11.2 Offline historical storage | Single-symbol/timeframe immutable Parquet snapshot, exact schema/hash, ordered positive OHLC, volume, coverage, duplicate/overlap and owner checks, synthetic import and deterministic read tested. | Real broker session alignment/calendar, multi-symbol catalog partitions, additional adversarial import coverage. |
| FR-11.3 Fourth tab | Actual navigation/deep link, all original tabs, disabled status, fixture browser and mobile checks passed. | Additional browser/theme and viewport matrix. |
| FR-11.4 Strategy configuration | Buy-and-hold and causal EMA crossover, fixed lots, long/short, explicit Decimal cost/margin and validation; Pydantic request and UI. | Broker-specific modes beyond supported bid-chart USD CFD/leveraged CFD. |
| FR-11.5 Candle simulation | Next-open EMA, fixed/prior-bar spread, gap-through stop, stop-first ambiguity, end close, strict coverage. Independent long/short results tested. | Full oracle matrix, verified session gaps and bar-alignment details. |
| FR-11.6 Cost and margin | Decimal gross/net, fee per side, swap signed with weekday/triple day convention, margin rate/leverage, rejected invalid lot and margin. Golden and reconciliation tests pass. | Real XM contemporaneous profit/margin diagnostics, intrabar swap precision and stop-out policy. |
| FR-11.7 Queued jobs | Dedicated queue, single Redis admission, time/row bounds, owner status, idempotency header, saved record reconciliation. Mock delivery with actual task and real isolated SQLite persistence tested. | Distributed Redis/Celery/PG smoke, worker outage/eviction and hard-timeout tests, HP heartbeat latency comparison. |
| FR-11.8 Saved runs | Mode discriminator, MT5 UUID code, owner private scope, `run_by`, pinned dataset/config/engine, native trades, 25 MiB guard, reopen and delete, CSV export. API isolation and UI reload tested. | Explicit workspace sharing if authorized, separate independently stored artifacts, retention and audit controls. |
| FR-11.9 Read-only isolation | No terminal order mutation, no Linux MT5 wheel, existing Delta protection/algo regression tests passed. | HP process isolation under representative background load. |

## Test evidence

Development host ARM64 Darwin, Python 3.13.5, DuckDB 1.5.6, repo-local Node environment. No Docker executable, PostgreSQL server or Redis server available in this development shell. Tests used isolated SQLite and mocked exchange/network/queue components as applicable. The repository baseline was 194 passed, 2 skipped before implementation.

| Command | Result |
|---|---|
| `cd backend && .venv/bin/ruff check .` | Passed. |
| `cd backend && .venv/bin/pytest -q -rs` | 204 passed, 2 skipped. The skips are existing Postgres-only OTP attempts and tick lock tests. |
| `cd backend && .venv/bin/pytest -q tests/unit/test_mt5_research.py` | 10 passed, including API→worker replay→SQLite persisted result, idempotence, 429, cross-owner dataset/job/result denial, shared Delta exclusion and delete. |
| `cd frontend && npm test && npm run build` | 13 passed; TypeScript/Vite build succeeded. Existing React Query bundler and chunk size warnings observed. |
| `make -C automation-testing test-financial` | 6 passed on approved isolated localhost run, including 4,032-case classification and boundary HTTP checks. Initial sandbox attempt was blocked from binding localhost; the approved rerun passed. |
| `make -C automation-testing test-api` | 7 passed (API/auth/authorization). |
| `make -C automation-testing test-smoke` | 3 passed. |
| `make -C automation-testing test-trading-safety` | 67 backend tests and 6 browser/API tests passed. |
| `make -C automation-testing test-trading` | Final rerun: all 14 passed in 20.2 s, including existing backtest, algo, dashboard, portfolio, protection, settings and new MT5 browser tests. Initial new test selector matched a hidden HTML option; corrected and reran successfully. |
| `make -C automation-testing test-mt5` | 1 passed after selector correction, including all four tabs, disabled feature, synthetic form, queued/success results, saved open, mask and 360px tab switch. Browser API fixtures intentionally mock MT5 job responses. |
| `git diff --check` | Passed. |

The 100,000-bar synthetic in-memory EMA benchmark (M1, sinusoidal prices, 3,182 trades) took 1.135 seconds, process peak RSS 82.4 MiB. This is a Mac engine-only test, not a measurement of full HP deployment or execution/protection loop latency. The optional compose config bounds worker memory to 768 MiB and CPU to 0.75 plus low shares; the actual deployment must verify baseline versus loaded p95 and heartbeat tolerances from 04_QA_AND_ROLLOUT.md.

## Financial and security verification

The long golden example produces executed-price gross $9.60, commission $0.40, signed triple swap −$0.30, net $8.90. The short next-open test produces entry 99.99, exit 99.03, gross $9.60, net $9.20 with zero swap. Gap-through stop at 99.00 yields 98.99 after slippage. The margin test rejects a $100 account when required margin plus entry commission exceeds it. Tests exercise deterministic fixture pinning, strict coverage, lot step and tamper rejection. Margin formula and official Windows package platform checked against [MetaQuotes symbol calculations](https://www.mql5.com/en/docs/constants/environment_state/marketinfoconstants) and [official PyPI distributions](https://pypi.org/project/MetaTrader5/). No broker parity claim.

The API has no ingestion path or terminal credentials. The collector reads data from an already signed-in, identity-matched terminal. Each dataset is assigned its owner by the trusted importer. No MT5 credential, account number or balance is stored in the manifest. No new live order endpoints or Delta mutations. The job status is scoped to the initiating owner, with durable saved record reconciliation after success; query parameter asset selection never grants access. Existing Delta shared browsing excludes MT5 mode. The existing static secret and OWASP regression suite passed. Snapshot source files, exported data and catalog are private local files; actual filesystem permissions remain the operator's responsibility. Data rights and actual broker terms must be verified prior to real export/sharing.

## Deployment, rollback and limitations

Follow [LOCAL_RUNBOOK.md](LOCAL_RUNBOOK.md) for actual fixture import, local Compose/WSL deployment, Windows setup and rollback. The default feature flag remains false for fresh installations. Preserve privacy filters when rolling back while MT5 rows exist. Server-specific deployment evidence follows below.

Known limitations: a snapshot has one symbol and timeframe, unknown gaps need explicit opt-in, no verified broker session calendar, current rather than historical contract specification, UTC and IST date input/display, fixed/previous completed bar spread and modeled candle stop order, approximate rollover and intrabar exit timing, entry margin only, no genuine ticks or historical FX conversion, private owner-only runs, limited result-size and catalog retention controls, no cancellation. The native Windows collector has been mock-tested but has not contacted XM. Actual HP disk, broker data, Windows package compatibility and deployment resource evidence are outstanding. The production release gate remains open pending these checks. The 25 MiB guard limits the saved/opened trade ledger; UI pages it in groups of 50 rows and the API supports bounded offset/limit trade retrieval from the guarded result.

Pending enhancements: real permitted Windows sample comparison; repeatable Redis/PG/Celery staging tests with worker kill/timeout/eviction; broker calendar and independent MQL5 contemporaneous margin/profit parity, additional financial/property/coverage tests; verified HP baseline and under-load headroom/latency; independently stored trade artifacts and explicit approved workspace sharing; genuine ticks, local authenticated auto-sync and sanitized AI Advisor (P1); bounded sweeps and walk-forward/MQL5 parity (P2). Live XM trading remains out of scope.


## Authorized deployment verification — HP and Oracle (2026-12-18)

Both servers use the versioned `mt5-20261218` application images. Previous images retained with `pre-mt5-20261218` tags. Both database schemas were already at Alembic 032. New catalog directories were populated with private synthetic fixtures for each existing account and the headless operator. No actual XM data or credentials were used. Existing database, Redis, archives, protection, realtime and portfolio-scheduler containers were preserved.

| Check | HP | Oracle |
|---|---|---|
| Public route | [HP backtesting](https://delta.amitkumartech.in/backtesting?asset=mt5), HTTP 200 | [Oracle backtesting](https://algotradedelta.duckdns.org/backtesting?asset=mt5), HTTP 200 after maintenance restart |
| Compose override | `deploy/hp/docker-compose.mt5.yml` | `deploy/oci/docker-compose.mt5.yml` |
| Memory and job cap | Dedicated MT5 worker, 768 MiB, 100k bars | Existing isolated research worker on micro VM, 25k bars, 64 MB DuckDB |
| Synthetic fixtures | 8 (7 existing users + operator) | 7 (6 existing users + operator) |
| API / queue / PostgreSQL smoke | `MT5-bfcfd69c-bbe5-411f-886e-09bc7a416c25` succeeded | `MT5-9c21c807-f5fb-4255-82ba-44a8134fbc11` succeeded |
| Synthetic result | 1 trade, USD 13.70 net | 1 trade, USD 13.70 net |
| Private saved-run read isolation | Passed | Passed |
| Critical worker uptime | Realtime/protection/portfolio remained healthy and retained previous 3-hour uptime | Realtime/protection/portfolio remained healthy and retained previous 13-hour uptime |

Oracle served its configured maintenance page during container recreation, then returned HTTP 200 and healthy backend status; worker and backend showed zero OOM restarts. A final health sample showed a transient unhealthy realtime worker with tick timeout warnings during the deployment window (07:07 and 07:12 UTC). At 07:12:46 UTC the worker was healthy again, failing streak 0, heartbeat age 1 second, no restart and no OOM. Protection and portfolio remained healthy. This is a measured capacity concern; no claim of unchanged p95 latency is made. Use HP for larger workloads while capacity tests remain outstanding. Real XM terminal connectivity, full broker coverage and comparative HP protection-latency benchmarking still require separate verification. A later ordinary deployment must include the relevant MT5 overlay to retain the explicit enabled configuration.
