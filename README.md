# Delta Research — BTC Options Backtesting, Algo Trading & Live Portfolio Platform

A full-stack quantitative research, hybrid backtesting, automated straddle execution, and live portfolio risk-management platform for **Delta Exchange India** BTC options. The platform combines **89.99M+ historical option trade ticks** and **33.66M+ 1-minute candles** in DuckDB with **PostgreSQL (Supabase)** persistence, **Celery** background workers, **NVIDIA NIM** AI coaching, and live **Delta Exchange India** trading & portfolio protection.

---

## Architecture Overview

```
                                  ┌────────────────────────┐
                                  │   Public Web Traffic   │
                                  │   (HTTPS / Caddy TLS)  │
                                  └───────────┬────────────┘
                                              │
                      ┌───────────────────────┴───────────────────────┐
                      │                                               │
               /api/(.*), /docs, /openapi.json                     /(.*)
                      │                                               │
                      ▼                                               ▼
         ┌─────────────────────────┐                     ┌─────────────────────────┐
         │     Backend Service     │◄───── proxy ────────│    Frontend Service     │
         │      (FastAPI ASGI)     │   BACKEND_URL       │   (React + Vite/Nginx)  │
         └────────────┬────────────┘                     └─────────────────────────┘
                      │
         ┌────────────┼────────────────────────┬────────────────────────┐
         │            │                        │                        │
         ▼            ▼                        ▼                        ▼
  ┌────────────┐┌───────────┐       ┌─────────────────────┐  ┌─────────────────────┐
  │ PostgreSQL ││   Redis   │       │   Offline DuckDB    │  │ Delta Exchange India│
  │ (Supabase) ││  (Broker) │       │ (Ticks + 1m Candles)│  │   & NVIDIA NIM API  │
  └────────────┘└─────┬─────┘       └─────────────────────┘  └─────────────────────┘
                      │
     ┌────────────────┼─────────────────────────┐
     ▼                ▼                         ▼
┌────────────────┐ ┌────────────────────────┐ ┌──────────────────────────┐
│ worker         │ │ realtime-worker + Beat │ │ protection (asyncio loop)│
│ queue: celery  │ │ queue: realtime        │ │ • every 250ms per account│
│ • Backtests    │ │ • 1s Algo Engine       │ │ • L2-book exit valuation │
│ • Sweeps       │ │ • 1m Active Snapshots  │ │ • 429 back-off           │
│ • Exports      │ │ • 1m Digest Emails     │ │                          │
└────────────────┘ └────────────────────────┘ └──────────────────────────┘
```

---

## Workspace Modules

### 1. Dashboard (`/` & `/dashboard`)
- **Account & Trading Snapshot**: Live Delta wallet balance, available margin, active open positions P&L, persisted PostgreSQL trade history win-rate & net P&L, and active Algo Engine status.
- **BTC Sideways & Hedge Readiness**: Real-time BTC spot price, recent move percentage vs threshold, and combined ATM straddle mark price.
- **AI Account Coach & Trade Advisor (NVIDIA NIM)**: Analyzes saved PostgreSQL trade history, open positions (`HOLD` / `CLOSE` decisions), historical mistakes, and account growth recommendations inside an interactive modal.
- **Saved Trade History**: Automatically synced order & fill ledger with balance visibility masking (`eye` toggle).

### 2. Research & Backtesting (`/backtesting`, `/gold/backtest`, `/option-buying`, `/automation`, `/data-explorer`)
- **BTC and Gold Options** share the configuration, results, saved runs and daily trade details at `/backtesting` and `/backtesting?asset=gold-options`. The legacy `/gold/backtest` link opens Gold Options. New backtests start with USD 1,000 or the equivalent in the display currency. New option backtests and algo drafts start at 100 BTC lots or 1,000 Gold lots per leg. Saved configurations retain their own sizes.
- **Strategy Backtest (`/backtesting`)** (`backend/app/services/option_ticks.py`, `backend/app/backtesting/btc_straddle.py`):
  - Attaches `delta_candles_1m.duckdb` (`READ_ONLY`) alongside `trades.duckdb` and `deribit.duckdb`.
  - Uses `.DEXBTUSD` 1-minute index closes (`spot_at`) to select the nearest traded ATM strike, falling back to put-call parity median when index history is unavailable.
  - Bridges pre-archive expiries, missing 15-minute buckets, and silent legs (`>= 2m` tick lull) using strictly causal 1-minute option candles (`open` at minute boundary or closed bar `<= t`, preferring `trade` bars over `mark`), tagging every trade as `ticks`, `hybrid`, or `candles_1m`.
  - Supports **percentage (%)** (default) or **points** Stop Loss and Take Profit, combined max USD exit cap, scheduled exits (`17:30 IST` expiry), weekday filters, `fee_bps` + `slippage_points`, 3× premium imbalance rebalancing, individual saved backtest deletion, and AI Advisor review.
- **Option Buying (`/option-buying`)** (`backend/app/services/option_buying.py`, `frontend/src/pages/OptionBuyingPage.tsx`):
  - Scans historical option ticks/bars across selectable **Sunday–Saturday** days for low-cost premiums (`$2–$10`) after `14:30 IST` that surge `20x+` before expiry, with 1m BTC spot movement & move-reason analysis, multi-column sorting, and CSV export.
- **Parameter Optimization (`/automation`)**: Multi-range sweeps (`Split yearly`, `Last 4 quarters`, custom ranges), ranked by Net Return %, Net P&L, Sharpe, or Drawdown with `.csv.gz` export and one-click `Replay →`.
- **Gold (XAUTUSD) Candle Backtester (`/backtesting?asset=gold`, or Gold Futures switcher in `/backtesting`)** (`backend/app/routes/gold_route.py`, `backend/app/gold/engine.py`, `frontend/src/components/forms/GoldBacktest.tsx`): Simulates XAUTUSD perpetual futures templates over verified 1m archive bars (`POST /api/gold/backtest`, `GET /api/gold/backtest/dates`, `GET|DELETE /api/gold/backtests*`) with risk sizing, stops/targets/trailing/breakeven, spread/slippage/funding modeling, Recharts equity curve (+ CSV/table export), simulated trade log, and one-click Paper Draft creation.
- **Historical Data Explorer (`/data-explorer`)**: Dynamic DuckDB archive coverage inspection across Deribit & Delta datasets.

### 3. Combined Algo & Paper Trading (`/algo-trade`)
Unified execution workspace managing **BTC Options Algos (`Paper` / `Live`)** and **Gold `XAUTUSD` Algos (`Paper Only`)** with asset tabs (`All Assets`, `BTC Options`, `Gold Paper` / `?asset=gold`):
  - Execution Mode (`Paper` dry-run default or `Live` Delta execution)
  - Expiry Cycle (`Daily 0DTE`, etc.), IST Entry/Exit windows (including next-day exit), weekday toggles
  - Position sizing (`Lots per Leg`), `Leverage (1x–200x)`, `Margin Mode` (`Portfolio` / `Cross` / `Isolated`)
  - Sideways BTC filter (`Max BTC Move %`), Combined Hard Stop Loss & Combined Take Profit (**`% Entry`**, **`Points`**, or **`USD ($)`**), Breakeven SL Lock Profit, Trailing SL Activation & Offset, Minimum Combined Premium, and **Emergency Stop** (`POST /api/algos/emergency-stop`).
- **Performance & History**:
  - Per-strategy equity/performance chart on the main page and full strategy detail pop-up with graphs & P&L statements.
  - Persisted PostgreSQL **Algo Trade Cycles** (`algo_trade_cycles`) tracking starting/ending capital, return %, and placed orders with a `View` pop-up for full cycle breakdown, plus chronological execution audit logs and AI Advisor pop-up.
- **Live execution safety**:
  - A live algo manages **only its own cycle's call & put legs**; manual or other positions on the same Delta account are never used for its SL/TP/trailing decisions or closed by it (account-wide protection is §5).
  - If one leg of the entry fails, the filled leg (or a leg Delta shows as filled after a timeout) is flattened with a reduce-only market order, the algo is marked `error`, an `Entry Failed` email is sent, and no further entry is attempted that day.
  - Entry window is `entry time` → `+5 min` IST, once per day; a per-algo Postgres advisory lock stops overlapping ticks from entering twice.

### 4. Portfolio & Live Delta Trading (`/portfolio`)
Four integrated sub-modules:
- **Overview (`/portfolio`)**: Reconciled day-wise balance ledger combining Delta wallet deposits/withdrawals, synced orders, and recent fills; click any day for a full trade breakdown modal.
- **Active & 1m Track (`/portfolio/active`)**:
  - Live open positions table with **Delta-accurate realizable UPNL** (`best_bid` for long options, `best_ask` for short options, falling back to `mark_price`), entry/mark prices, margin (Portfolio Margin aware), expiry countdown, and live Greeks (`Δ / Θ / ν`).
  - Minute-by-minute intraday realized + open MTM P&L chart (`Current Day Progress`), High/Low day P&L, exact Delta Stop Loss / Take Profit order detection (`stop_order_type`), per-position approximate SL/TP USD targets, and a **Place Live Order Ticket** (Market/Limit, Leverage, Reduce-only).
- **Trade History (`/portfolio/history`)**: Filterable and exportable synced fills and order history.
- **Option Chain (`/portfolio/chain`)**: Live BTC options chain from Delta Exchange India with strikes, bids/asks, mark prices, IV, Greeks, and one-click order/straddle prefill.

### 5. Portfolio Balance Protection & Trailing Stoploss
Configured in **Profile & Trading Defaults** (`/profile` or header modal):
- **Max Combined Loss Limit (USD)**: Automatically closes all active Delta positions when combined unrealized loss hits your threshold (checked every **250 ms** by the `protection` service and on live refresh). The limit is judged on **net exit P&L**: what closing now would realize after walking the live L2 order book for your size, minus estimated round-trip fees — not the top-of-book quote, which understates the loss on thin option books. The poll rate is capped to ≤30% of Delta's per-user quota (20,000 units / 5 min) and pauses per account on HTTP 429 until `X-RATE-LIMIT-RESET`. Tune with `PROTECTION_INTERVAL_MS` (floor 150 ms). Protection resets its peak/floor when the set of open positions changes, and only closes live algo cycles it owns.
- **Portfolio Trailing Stoploss & Breakeven Lock**:
  - Monitors your complete portfolio combined unrealized P&L **without modifying any SL/TP orders on Delta Exchange**.
  - **Activation Profit (USD)**: Once combined P&L reaches this threshold (e.g. `+$15`), trailing protection activates.
  - **Breakeven Lock Profit (USD)**: Immediately locks a minimum profit floor above breakeven (e.g. `+$2`) so a winning portfolio never turns into a loss.
  - **Trailing Offset from Peak (USD)**: Trails the stop floor upward (`max(breakeven_profit, peak_pnl - trail_offset)`) as portfolio profit rises, closing all positions automatically if P&L pulls back to the locked floor.

### 5a. Trading Mode (global live-trading switch)
Shown in the header on every page. Enforced server-side in `DeltaClient` on **every** order, cancel, edit and leverage call, read fresh from the database each time, and fail-closed:
- **Read Only** — no orders of any kind; protection does not act.
- **Close Only** (default for every account, including after migration `020`) — only reduce-only orders and cancels of non-protective orders. Balance protection, algo exits and manual closes still work; algos do **not** open new cycles (`blocked_trading_disabled`).
- **Live** — everything allowed. Turning it on requires the user's own Delta key, a successful credential check, and typing `ENABLE LIVE TRADING`. Every change is written to `audit_events`.
- **Disconnected** — no Delta key saved.
The workspace operator's mode comes from `OPERATOR_TRADING_MODE` (default `close_only`).

### 6. Authentication, Profiles & Encrypted Credentials
- Supports Email/Password signup with OTP verification, Google OAuth / Supabase Auth linking (incl. PKCE), and Workspace Operator Token access.
- Per-user encrypted storage (Fernet/AES) for **Delta Exchange India API keys** and **NVIDIA NIM API keys + model selection** (`nvidia/nemotron-3.5-bolt-e4b` default, switchable in-app).

### 7. Email Notifications & Digests
- Per-user SMTP settings in Profile (`PUT|DELETE /api/profile/smtp`, `POST /api/profile/smtp/test`).
- **Action emails** on algo entry/exit (SL, TP, trailing SL, scheduled exit), entry failures, exchange errors, and balance-protection closes, with NVIDIA NIM analysis when configured.
- **Scheduled AI account digests** every `5 min`–`7 days` (`digest_interval_minutes`, default `60`), or on demand via `POST /api/profile/smtp/digest-now`.

### 8. Journal, Risk & System Health
- **Trading Journal (`/journal`)**: Per-trade entries with strategy/mistake tags, P&L, entry/exit rationale, and lessons learned (`/api/journal`).
- **Portfolio Risk Center (`/risk`)**: Risk summary built from live overview and active positions.
- **System Health (`/system-health`)**: Execution mode, Delta connectivity, archive status, worker schedule, and protection status.

### 9. Gold (XAUT) Workspace (`/gold`, `/gold/backtest`)
Market data, candle backtesting and **paper-only** trading for the Delta India `XAUTUSD` linear perpetual (0.001 XAUT/contract, tick 0.01):
- **Data (`/gold`)**: full public 1-minute history (trade, mark, funding, index) from listing (2026-04-17) via
  `python -m scripts.gold_data sync|snapshot|audit` (resumable, checksummed Parquet snapshots, per-day coverage audit).
  Delta publishes no historical ticks; `python -m scripts.gold_recorder` records public WebSocket ticks going forward.
- **Backtest engine (`/backtesting?asset=gold`)** (`app/gold/engine.py`, `POST /api/gold/backtest`): causal bars, next-candle fills with spread/slippage, conservative
  stop/target rules, Decimal ledger with taker fee + 18% GST and estimated funding (% per 4h), saved per-owner run library and one-click Paper Draft generation.
- **Paper algos (`/algo-trade?asset=gold`)**: disabled drafts (`enabled: false`, `mode: "paper"`) created from Gold backtests or directly on the Algo & Paper page; paper replays the same engine on live public data
  (simulated fills, never an order route). Legacy `/gold/paper` redirects cleanly to `/algo-trade?asset=gold`. There is no live Gold execution.
- API under `/api/gold/*`. Disable with `GOLD_ENABLED=false`.

---

## Offline BTC Options Archives (`options-data/`)

- **`options-data/trades.duckdb`**: Delta Exchange India BTC option trade ticks (`64,818,827` ticks across `86,319` contracts, `2024-04-01` to `2026-11-28`, `0` invalid rows) with materialized `archive_buckets`.
- **`options-data/delta_candles_1m.duckdb`**: Delta `.DEXBTUSD` 1-minute spot index (`1,549,379` bars, `2023-12-18` to `2026-11-28`) plus 1-minute option trade OHLCV (`13,728,307` bars) and `MARK` candles (`18,386,406` bars; `32,114,713` option bars across `13,431` symbols).
- **`options-data/deribit.duckdb`**: Deribit inverse BTC option trade ticks (`25,172,584` unique ticks across `96,849` contracts, `2016-11-29` to `2026-11-28`).
- **Combined Totals**: `89,991,411` option trade ticks and `33,664,092` 1-minute bars audited in `options-data/completeness_report.json`.

---

## Project Structure

```
├── backend/
│   ├── alembic/
│   │   └── versions/             # Migrations 001–020 (users, portfolio, backtests, NIM AI, protection, algo, journal, SMTP/digests, SL/TP units, trading modes + audit events)
│   ├── app/
│   │   ├── backtesting/          # Hybrid straddle simulator, multi-range automation, reports
│   │   ├── core/                 # Config, security, encryption, logging, exceptions
│   │   ├── db/                   # Async SQLAlchemy engine, session management, base model
│   │   ├── integrations/         # Delta Exchange India REST/HMAC client, NVIDIA NIM client
│   │   ├── models/               # User, Backtest, Portfolio, AlgoStrategy, AlgoCycle ORM models
│   │   ├── repositories/         # Database persistence layers
│   │   ├── routes/               # FastAPI routers (ai, algo, auth, backtest, dashboard, portfolio, profile, settings)
│   │   ├── schemas/              # Pydantic request/response schemas
│   │   ├── services/             # DuckDB option ticks, portfolio reconciliation & protection, algo engine, AI coach
│   │   ├── strategies/           # BTC ATM Straddle rules and cost helpers
│   │   └── workers/              # Celery app + Beat schedule (backtest_tasks, portfolio_tasks)
│   ├── tests/                    # Pytest unit and integration tests
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── api/                  # Typed Axios clients (ai, algo, auth, backtest, dashboard, portfolio, profile)
│   │   ├── components/
│   │   │   ├── forms/            # StraddleBacktest, Calendar, RunAnalytics, PremiumField, NvidiaNimConfig
│   │   │   ├── modals/           # AiAdvisorModal, ProfileModals (Profile, Defaults, API Keys, Balance Protection)
│   │   │   └── ui/               # CustomSelect, TimePicker, Icon, Workspace shell
│   │   ├── pages/                # DashboardPage, Backtesting, BacktestAutomations, AlgoTradePage, PortfolioPage, ProfilePage, AuthPage
│   │   ├── types/                # Shared TypeScript interfaces
│   │   ├── utils/                # CSV export utilities
│   │   ├── App.tsx
│   │   ├── navigation.ts
│   │   └── style.css             # Responsive desktop & mobile layout + light/dark/system themes
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── package.json
│   └── vite.config.ts
├── deploy/
│   └── oci/                      # Oracle Cloud VM bootstrap, Caddyfile, micro compose & deploy script
├── scripts/
│   ├── setup.sh                  # Bootstrap .env & start Docker services
│   ├── migrate.sh                # Run Alembic migrations
│   ├── audit_options_data.py     # Generate completeness_report.json across all archives
│   ├── build_clean_archives.py   # Build/fill Delta, Deribit, and 1m candle DuckDB archives
│   ├── import_option_ticks.py    # Import Delta BTC option CSVs into DuckDB
│   ├── combined_options.py       # Query unified cross-venue DuckDB views
│   ├── candle_straddle_backtest.py # Hybrid tick + 1m candle CLI backtester
│   └── test_delta_api.py         # Verify Delta India API connectivity
├── docker-compose.yml
├── docker-compose.prod.yml
└── vercel.json
```

---

## API Reference

Protected endpoints accept session cookies, user bearer tokens, or `Authorization: Bearer <API_TOKEN>`:

- **Health**: `GET /health`
- **Auth (`/api/auth`)**:
  - `GET /session`, `GET /providers`
  - `POST /signup`, `POST /verify-email`, `POST /resend-otp`, `POST /login`, `POST /logout`
  - `POST /forgot-password`, `POST /reset-password`
  - `GET /google/url`, `POST /google/callback`, `POST /supabase/callback`, `POST /supabase/pkce`
- **Profile & Keys (`/api/profile`, `/api/settings/delta`)**:
  - `GET|PUT /api/profile` (profile, trading defaults, Balance Protection & Trailing SL settings)
  - `PUT /api/profile/password`
  - `PUT|DELETE /api/profile/delta-key`, `PUT|DELETE /api/profile/operator-token`, `PUT|DELETE /api/profile/nvidia-nim`
  - `POST|DELETE /api/profile/google/link`, `POST /api/profile/supabase/link`, `POST /api/profile/supabase/pkce-link`
  - `PUT|DELETE /api/profile/smtp`, `POST /api/profile/smtp/test`, `POST /api/profile/smtp/digest-now`
  - `GET|PUT|DELETE /api/settings/delta` (operator token only)
- **Dashboard (`/api/dashboard`)**:
  - `GET /summary`, `POST /ai-insights`
- **Backtesting & Automation (`/api/backtests`)**:
  - `GET /completeness`, `GET /btc-atm-straddle/dates`, `POST /btc-atm-straddle/entry-reference`
  - `POST /btc-atm-straddle`, `POST /btc-atm-straddle/summary`, `POST /btc-atm-straddle/sweep`, `POST /btc-atm-straddle/day-timeline`
  - `POST /option-buying`
  - `GET /automation/dates`, `POST /automation/preview`, `POST /automation`, `GET /automation/{batch_id}/runs`, `POST /automation/{batch_id}/export`, `GET /automation/{batch_id}/heatmap`, `GET /automation-download/{token}`
  - `GET /saved`, `GET /saved/{backtest_id}`, `DELETE /saved/{backtest_id}`
  - `GET /jobs/{job_id}`, `GET /jobs/{job_id}/sweep-export`
  - `POST /monte-carlo`, `POST /walk-forward`
- **Algo Trade (`/api/algos`)**:
  - `GET /`, `POST /`, `PUT /{algo_id}`, `PATCH /{algo_id}/mode`, `POST /{algo_id}/toggle`, `POST /{algo_id}/evaluate`, `DELETE /{algo_id}`
  - `POST /emergency-stop`
- **Trading Journal (`/api/journal`)**:
  - `GET /`, `POST /`, `PUT /{entry_id}`, `DELETE /{entry_id}`
- **Portfolio & Live Trading (`/api/portfolio`)**:
  - `GET /overview`, `GET /day/{day}`, `GET /active`, `POST /active/send-ai-email`, `GET /intraday`, `POST /track-now`
  - `GET /history`, `GET /option-chain`
  - `POST /orders`, `PUT /orders/{order_id}`, `DELETE /orders/{order_id}`
  - `POST /positions/close`, `POST /straddle`
- **AI Advisor (`/api/ai`)**:
  - `GET /models`, `POST /advise`

---

## Running Locally

### Option 1: Docker Compose (Recommended)
1. **Bootstrap & Start**:
   ```bash
   ./scripts/setup.sh
   ```
   Or rebuild services cleanly:
   ```bash
   docker compose up -d --build --remove-orphans
   ```
2. **Access the Application**:
   - Web UI: [http://localhost:8080](http://localhost:8080)
   - Interactive OpenAPI Docs: [http://localhost:8080/docs](http://localhost:8080/docs)
   - Sign in with Email/Google or use `API_TOKEN` from `.env` for operator mode.
3. **Database Migrations**:
   ```bash
   ./scripts/migrate.sh
   ```

### Option 2: Without Docker
- **Backend**:
  ```bash
  cd backend
  python -m venv .venv && source .venv/bin/activate
  pip install -r requirements.txt
  export DATABASE_URL="postgresql+asyncpg://algo:password@localhost:5432/algo"
  export API_TOKEN="your-dev-secret-token"
  export REDIS_URL="redis://localhost:6379/0"
  pytest && ruff check .
  uvicorn app.main:app --reload --port 8000
  ```
- **Workers** — run all three, or balance protection / algos never run:
  ```bash
  cd backend
  # balance protection loop (250ms):
  python -m app.workers.protection_loop
  # Celery: one process for local dev (must include the realtime queue)...
  celery -A app.workers.worker:worker worker -B -Q celery,realtime --loglevel=info
  # ...or split like production (backtests can't starve algo exits):
  celery -A app.workers.worker:worker worker -Q celery --concurrency=2
  celery -A app.workers.worker:worker worker -B -Q realtime --concurrency=2
  ```
- **Frontend**:
  ```bash
  cd frontend
  npm install
  npm run build
  npm run dev
  ```
  The Vite dev server runs on `http://localhost:5173` and proxies `/api` to `BACKEND_URL` (default `http://127.0.0.1:8000`).

---

## Production Deployment (Oracle Cloud Infrastructure)

Production deployment scripts and compose overrides live under `deploy/oci/`:
- `deploy/oci/bootstrap-vm.sh` — Provisions Docker, swap, and firewall rules on an OCI Ubuntu VM.
- `deploy/oci/Caddyfile` — Automatic HTTPS reverse proxy (`algotradedelta.duckdns.org`).
- `deploy/oci/docker-compose.micro.yml` — Memory-tuned compose override for micro instances.
- `deploy/oci/deploy.sh` defaults to the 1 GB micro override with Caddy HTTPS. It builds the frontend locally and uses a shared backend image. The alternate `COMPOSE_FILE=deploy/oci/docker-compose.prod.yml` omits Caddy.
- [1 GB deployment, test results and rollback](deploy/oci/MICRO.md) covers the research worker, minute scheduler, always-on trading loops, resource limits and migration 025.


---

## Automation Testing Ecosystem (`automation-testing/`)

An independent UI (Playwright + TypeScript + Axe-core), API (Pytest + HTTPX + Hypothesis), Performance (Locust), and **4,032-case Backtesting Matrix** (`24 × 24 × 7`) automation framework lives in `automation-testing/`:

```bash
cd automation-testing
make test-setup          # Install UI & API test dependencies
make test-smoke          # Fast API + UI smoke suite
make test-api            # Full API regression (excludes exhaustive matrix)
make test-ui             # Full Playwright UI suite
make test-financial      # Independent financial oracle parity & invariants
make backtest-generate   # Generate 4,032-case matrix catalog (CSV/JSON/HTML)
make backtest-preview    # Preview 1,932 valid + 2,100 negative matrix counts
make backtest-day DAY=Monday
make backtest-exhaustive CONFIRM=1 WORKERS=2
```

## Terminal navigation and verification

The workspace groups BTC research, Gold validation, execution, portfolio and system tools by task. Ctrl/Cmd+K searches these destinations. Settings includes table density. Replay results offer a session range, an accessible P&L table and an INR CSV download. The read-only automated testing directory is at `/testing`. Implementation and verification records are in [docs/ui-ux](docs/ui-ux/PROGRESS.md).

Open `/strategy-builder` to configure a BTC strategy directly. New strategies default to paper and are saved inactive. A lost order-ticket response prompts reconciliation with Delta before the ticket can submit again in that view.
