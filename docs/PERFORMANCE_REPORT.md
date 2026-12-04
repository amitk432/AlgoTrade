# Performance Report — Delta Research

**Date:** 2026-12-01  
**Environment:** Local macOS host (`backend/.venv` Python 3.13, Node 22, Vite 6.4.6) & Docker Compose (`backend`, `worker`, `frontend`, `redis`).

## 1. Measured Application Benchmarks

| Workload / Metric | Measured Result | Notes |
|---|---|---|
| **Vite Production Build** | `1.51s` (`588` modules) | Route-level `React.lazy` code-splitting enabled for all pages |
| **Main App Bundle (`index-*.js`)** | `339.05 kB` (`107.73 kB` gzip) | Down from monolithic single-chunk bundle |
| **Main Stylesheet (`index-*.css`)** | `45.20 kB` (`9.22 kB` gzip) | Single tokenized CSS stylesheet |
| **Option Buying 30-Day DuckDB Scan** | `226.1 ms` | `2025-11-01` → `2025-11-30`: `30` days, `772` qualifying `$2–$10` contracts, `32` `20x+` hits + 1m BTC spot lookup |
| **Backend `/health` Endpoint** | `215.4 ms` (`HTTP 200`) | FastAPI ASGI local Docker container |
| **Backend Unit & Integration Suite (`pytest`)** | `72 passed` in `2.33s` | Includes DuckDB in-memory tests, FastAPI TestClient, and financial parity suite |

## 2. Implemented Optimizations

1. **Frontend Code Splitting & Caching**
   - All workspace pages (`DashboardPage`, `Backtesting`, `OptionBuyingPage`, `AlgoTradePage`, `PortfolioPage`, `PortfolioRiskPage`, `DataExplorerPage`, `StrategyComparePage`, `SystemHealthPage`, `ProfilePage`) are lazy-loaded via `React.lazy` + `Suspense`.
   - TanStack React Query `staleTime` configured per-domain (`60s` for archive completeness, `30s` for portfolio overview, `5s–10s` polling only when viewing live chain/active positions).
2. **DuckDB Predicate Pushdown & Vectorized Joins**
   - `option_buying.py` pushes date/time/price filters directly into DuckDB via `UNNEST(...)` joins and uses a single sorted `bisect_right` pass for 1m BTC spot index lookups (`226.1 ms` for 30 days of tick data).
   - Source DuckDB archives (`trades.duckdb`, `delta_candles_1m.duckdb`, `deribit_daily_usd.duckdb`) remain `READ_ONLY`.
3. **Celery Worker Fairness**
   - Configured `worker_prefetch_multiplier = 1` and `task_acks_late = True` in `backend/app/workers/worker.py` so long-running backtest/sweep tasks are not prefetched. Beat tasks (`check-balance-protection-1s`, `run-active-algos-1s`, `track-active-portfolio-1m`, `send-scheduled-digests-1m`) are routed to a separate `realtime` queue served by its own `realtime-worker`, so they never wait behind backtests.
   - `NullPool` preserved for PostgreSQL/Supabase PgBouncer compatibility.

## 3. Remaining Constraints
- `AreaChart-*.js` Recharts chunk is `406.78 kB` (`110.96 kB` gzip), loaded on demand only on chart-heavy routes.
- OCI production runs on `VM.Standard.E2.1.Micro` (`1 GB` RAM + `4 GB` swap), so the backtest `worker` runs `--concurrency=1 --max-tasks-per-child=200` and the `realtime-worker` runs `--concurrency=2 --max-tasks-per-child=2000` (see `deploy/oci/docker-compose.micro.yml`).
