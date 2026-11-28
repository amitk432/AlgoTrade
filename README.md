# BTC Options Straddle Backtesting & Automation Platform

A production-ready offline research, hybrid backtesting, and multi-range parameter automation platform for **Delta Exchange India** BTC options. The platform fuses millisecond Delta option trade ticks with 1-minute `.DEXBTUSD` index and option trade/mark candles in DuckDB, and serves two focused workspace modules: **Manual Backtest** and **Automation**.

---

## Architecture Overview

```
                                  ┌────────────────────────┐
                                  │   Public Web Traffic   │
                                  └───────────┬────────────┘
                                              │
                      ┌───────────────────────┴───────────────────────┐
                      │                                               │
               rewrites: /api/(.*)                               rewrites: /(.*)
               /docs, /openapi.json                                   │
                      │                                               │
                      ▼                                               ▼
         ┌─────────────────────────┐                     ┌─────────────────────────┐
         │     Backend Service     │◄───── bindings ─────│    Frontend Service     │
         │      (FastAPI ASGI)     │   BACKEND_URL       │      (Vite + React)     │
         └────────────┬────────────┘                     └─────────────────────────┘
                      │
         ┌────────────┼────────────────────────┐
         │            │                        │
         ▼            ▼                        ▼
  ┌────────────┐┌───────────┐       ┌────────────────────────┐
  │ PostgreSQL ││   Redis   │       │    Offline DuckDB +    │
  │ (Runs/Jobs)││  (Broker) │       │  Delta India REST API  │
  └────────────┘└─────┬─────┘       └────────────────────────┘
                      │
                      ▼
         ┌─────────────────────────┐
         │      Celery Worker      │
         │   (Manual Replay &      │
         │  Multi-Range Sweeps)    │
         └─────────────────────────┘
```

---

## Core Capabilities

### 1. Unified Offline BTC Options Archives (`options-data/`)
- **`options-data/trades.duckdb`** (`1,007.26 MB`): Delta Exchange India BTC option trade ticks (`64,818,827` ticks across `86,319` contracts, `2024-04-01` to `2026-11-28`, `0` invalid rows) with materialized `archive_buckets`.
- **`options-data/delta_candles_1m.duckdb`** (`780.51 MB`): Delta `.DEXBTUSD` 1-minute spot index (`1,549,379` bars, `2023-12-18` to `2026-11-28`) plus 1-minute option trade OHLCV (`13,728,307` bars) and `MARK` candles (`18,386,406` bars; `32,114,713` option bars total across `13,431` symbols and `289` pre-archive/gap expiries from `2023-12-29` to `2026-11-28`).
- **`options-data/deribit.duckdb`** (`614.01 MB`): Deribit inverse BTC option trade ticks (`25,172,584` unique ticks across `96,849` contracts, `2016-11-29` to `2026-11-28`, `0` duplicate `trade_id`s).
- **Combined Totals**: `89,991,411` real option trade ticks (`89,526,788` regular ticks in `combined_ticks`) and `33,664,092` 1-minute bars audited in `options-data/completeness_report.json`.

### 2. Hybrid BTC ATM Short Straddle Engine
- **True Spot Strike Selection & Gap Bridging** (`backend/app/services/option_ticks.py`, `backend/app/backtesting/btc_straddle.py`):
  - Attaches `delta_candles_1m.duckdb` (`READ_ONLY`) alongside `trades.duckdb`.
  - Uses `.DEXBTUSD` 1-minute index closes (`spot_at`) when available to pick the nearest traded ATM strike, falling back cleanly to put-call parity median when index history is absent.
  - Combines real trade ticks first and bridges pre-archive expiries, missing 15-minute buckets, or silent legs (`>= 2m` tick lull) using strictly causal 1-minute option candles (`open` at minute boundary or closed bar `<= t`, preferring `trade` bars over `mark`), tagging every trade with `ticks`, `hybrid`, or `candles_1m`.
- **Execution Costs & Risk Analytics** (`backend/app/strategies/btc_atm_straddle.py`, `btc_straddle.py`):
  - Models maker/taker fee assumptions (`fee_bps` of spot notional capped at 10% of leg premium) and round-trip `slippage_points` alongside gross P&L.
  - Reports Gross & Net P&L (INR / USD), ROI %, Sharpe ratio, win rate, profit factor, max drawdown, win/loss streaks, monthly breakdowns, equity curve, and leg fill ledgers.
  - Supports customizable stop loss (% or points), take profit (% or points), max USD exit cap, scheduled exits (`17:30 IST` expiry), weekday filters, and 3× premium imbalance rebalancing.

### 3. Multi-Range Automation Module
- Dedicated **Automation** workspace (`frontend/src/pages/BacktestAutomations.tsx`, `/automation`) with seamless handoff from **Manual Backtest** (`Automate Across Time Ranges →`) and row replay (`Replay →` back to `/`).
- Sweeps combinations of entry times, exit times, stop losses, and take profits across **multiple distinct date periods** (`date_ranges`, with one-click `Split yearly`, `Last 4 quarters`, and custom range rows), ranking all runs by Net Return %, Net P&L, Sharpe, or Drawdown with async CSV export.

---

## Frontend UI & Custom Controls

- Focused dual-module navigation: **Manual Backtest** (`/`) and **Automation** (`/automation`), plus header **Data Completeness** and **Operator Access & Delta API** modals and Theme toggle (System / Light / Dark).
- Custom accessible controls replacing all native browser `<select>`, `<input type="date">`, and `<input type="time">` controls:
  - `CustomSelect` (`frontend/src/components/ui/CustomSelect.tsx`)
  - `TimePicker` (`frontend/src/components/ui/TimePicker.tsx`) — 24h IST selector with quick presets
  - `Calendar` (`frontend/src/components/forms/Calendar.tsx`) — range picker with live per-day archive coverage dots (`ticks`, `hybrid`, `candles_1m`, `partial`)

---

## Project Structure

```
├── backend/
│   ├── app/
│   │   ├── backtesting/          # Hybrid straddle simulator, multi-range automation, portfolio, reports
│   │   ├── core/                 # Config, security (bearer auth), logging, exceptions
│   │   ├── db/                   # Async SQLAlchemy engine, session management, base model
│   │   ├── integrations/         # Delta Exchange HMAC-SHA256 authentication
│   │   ├── models/               # SQLAlchemy ORM models
│   │   ├── repositories/         # Database persistence layers
│   │   ├── routes/               # FastAPI routers (auth, backtests, settings)
│   │   ├── schemas/              # Pydantic request/response schemas
│   │   ├── services/             # Tick/candle DuckDB store, preflight, refresh, exports, results
│   │   ├── strategies/           # BTC ATM Straddle strategy rules and cost helpers
│   │   └── workers/              # Celery worker configuration and async backtest tasks
│   ├── alembic/                  # Database migrations
│   ├── scripts/                  # CLI backtest & sweep utilities
│   ├── tests/                    # Unit and integration tests
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/                  # Axios client and typed backtesting API handlers
│   │   ├── components/
│   │   │   ├── forms/            # StraddleBacktest, Calendar, RunAnalytics, currency/date helpers
│   │   │   └── ui/               # CustomSelect, TimePicker, Icon, Workspace shell
│   │   ├── pages/                # Backtesting (/), BacktestAutomations (/automation)
│   │   ├── utils/                # CSV utilities
│   │   ├── App.tsx
│   │   ├── navigation.ts
│   │   └── style.css
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── package.json
│   └── vite.config.ts
├── scripts/
│   ├── setup.sh                  # Bootstrap .env & start Docker services
│   ├── migrate.sh                # Run Alembic migrations
│   ├── import_option_ticks.py    # Import Delta BTC option CSVs into DuckDB
│   ├── build_clean_archives.py   # Build/fill Delta, Deribit, and 1m candle DuckDB archives
│   ├── combined_options.py       # Query unified cross-venue DuckDB views
│   ├── candle_straddle_backtest.py # Hybrid tick + 1m candle CLI backtester
│   ├── audit_options_data.py     # Generate completeness_report.json across all archives
│   └── test_delta_api.py         # Verify Delta India API connectivity
├── docker-compose.yml
├── docker-compose.prod.yml
└── vercel.json
```

---

## API Reference

Protected endpoints require `Authorization: Bearer <API_TOKEN>` (read-only routes are open when unauthenticated; mutation/execution routes require operator auth):

- `GET /health` — Service health probe.
- `GET /api/auth/session` — Validate operator or read-only session.
- `GET|PUT|DELETE /api/settings/delta` — Manage encrypted Delta Exchange India credentials.
- `GET /api/backtests/completeness` — Archive totals and per-day coverage status (`ticks`, `hybrid`, `candles_1m`, `partial`).
- `GET /api/backtests/btc-atm-straddle/dates` — Available Manual Backtest date bounds.
- `POST /api/backtests/btc-atm-straddle` — Enqueue single/session straddle job.
- `POST /api/backtests/btc-atm-straddle/summary` — Enqueue full Manual Backtest summary & ledger job (supports `fee_bps`, `slippage_points`, `rebalance_on_imbalance`).
- `POST /api/backtests/btc-atm-straddle/sweep` — Enqueue SL/TP sweep with CSV export.
- `GET /api/backtests/automation/dates` — Available Automation date bounds and `data_end_utc`.
- `POST /api/backtests/automation/preview` — Preview slot/configuration count across date periods.
- `POST /api/backtests/automation` — Enqueue multi-range Automation sweep (`date_ranges`, `fee_bps`, `slippage_points`).
- `GET /api/backtests/automation/{batch_id}/runs` — Query ranked Automation run results.
- `POST /api/backtests/automation/{batch_id}/export` — Enqueue CSV export for Automation results.
- `GET /api/backtests/jobs/{job_id}` — Poll Celery task progress & result.
- `GET /api/backtests/jobs/{job_id}/sweep-export` — Download compressed `.csv.gz` export.

---

## Running with Docker Compose

1. **Bootstrap & Start**:
   ```bash
   ./scripts/setup.sh
   ```
   Or rebuild services cleanly:
   ```bash
   docker compose up -d --build --remove-orphans
   ```
2. **Access the Application**:
   - Web UI: [http://localhost:8080](http://localhost:8080) (**Manual Backtest** at `/`, **Automation** at `/automation`)
   - Interactive OpenAPI Docs: [http://localhost:8080/docs](http://localhost:8080/docs)
   - Click **Sign In** in the header and paste `API_TOKEN` from `.env` to run backtests, manage Delta Exchange credentials, or trigger sweeps.
3. **Database Migrations**:
   ```bash
   ./scripts/migrate.sh
   ```
4. **Offline Data Audits & CLI Backtesting**:
   ```bash
   backend/.venv/bin/python scripts/audit_options_data.py
   backend/.venv/bin/python scripts/combined_options.py
   backend/.venv/bin/python scripts/build_clean_archives.py --fill-candle-gaps
   backend/.venv/bin/python scripts/candle_straddle_backtest.py --start 2024-01-01 --end 2026-11-28
   ```

---

## Local Development (Without Docker)

### Backend
```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

export DATABASE_URL="postgresql+asyncpg://algo:password@localhost:5432/algo"
export API_TOKEN="your-dev-secret-token"
export REDIS_URL="redis://localhost:6379/0"

pytest
ruff check .
uvicorn app.main:app --reload --port 8000
```

### Frontend
```bash
cd frontend
npm install
npm run build
npm run dev
```
The Vite dev server runs on `http://localhost:5173` and proxies `/api` to `BACKEND_URL` (default `http://127.0.0.1:8000`).
