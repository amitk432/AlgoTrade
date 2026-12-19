# Split Architecture: Algo Trading (OCI) & Backtesting (HP)

## Overview
The platform is split into two focused applications sharing a single source of truth (`packages/shared` / `backend/app` + `frontend/src`):

| Concern | **Algo Trading (`apps/algo-trading`)** | **Backtesting (`apps/backtesting`)** |
|---|---|---|
| **Server** | Oracle Cloud (OCI) — `129.225.68.21` | HP Server — `100.111.203.64` |
| **Domain** | `https://algotradedelta.duckdns.org` | `https://delta.amitkumartech.in` |
| **Backend Entry** | `apps/algo-trading/backend_main.py` (`53` OpenAPI paths) | `apps/backtesting/backend_main.py` (`86` OpenAPI paths) |
| **Backend Runtime** | Lean (`fastapi`, `uvicorn`, `sqlalchemy`, `asyncpg`, `alembic`, `httpx`, `websockets`, `cryptography`) — **no DuckDB/Celery/Redis** | Full (`duckdb`, `XlsxWriter`, `celery[redis]`, MT5, Delta Neutral) |
| **Frontend Mode** | `VITE_APP_MODE=algo` (**11 JS chunks**) | `VITE_APP_MODE=backtesting` (**17 JS chunks**) |
| **Top Menus** | `Terminal`, `Algos` (BTC/Gold), `Portfolio`, `Risk`, `System`, `AI` | `Backtest` (BTC/Gold/MT5), `Delta Neutral`, `MT5`, `System`, `AI` |
| **Workers** | `realtime-worker`, `protection`, `portfolio-scheduler` | `worker` (Celery), `mt5-worker`, `gold-recorder` |
| **Heavy Data** | None (live WS + Postgres only) | `options-data` (`4.1 GB`), `gold-data`, `mt5-data` |
