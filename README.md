# Delta Research — BTC & Gold Options Backtesting, Algo Trading & Live Portfolio Platform

A full-stack quantitative research, hybrid options & futures backtesting, automated straddle execution, and live portfolio risk-management platform for **Delta Exchange India**. Covers **BTC Options**, **Gold (`XAUT`) Options**, and research-only **Gold (`XAUTUSD`) Perpetual Futures**, backed by **89.99M+ historical option ticks** and **33.66M+ 1-minute candles** in DuckDB, **PostgreSQL (Supabase / self-hosted Postgres 17)** persistence, isolated asyncio execution/protection processes, **Celery** research workers, **NVIDIA NIM** AI coaching, and centralized email notifications.

- **Production:** Algo Trading: `https://algo.amitkumartech.in` (OCI 1 GB Micro VM, Caddy TLS) · Backtesting: `https://backtest.amitkumartech.in` (HP Server, Cloudflare Tunnel)
- **Full Documentation Index:** [`docs/README.md`](docs/README.md)
- **Product Requirements:** [`PRD.md`](PRD.md) (v2.0 with MT5 v2.1 addendum) · **Release History:** [`CHANGELOG.md`](CHANGELOG.md)

---

## Architecture Overview

```
                                  ┌────────────────────────┐
                                  │   Public Web Traffic   │
                                  │   (HTTPS / Caddy TLS)  │
                                  └───────────┬────────────┘
                                              │
                      ┌───────────────────────┴───────────────────────┐
               /api/(.*), /docs, /openapi.json                     /(.*)
                      ▼                                               ▼
         ┌─────────────────────────┐                     ┌─────────────────────────┐
         │     backend (FastAPI)   │◄───── proxy ────────│  frontend (React/Vite,  │
         │  86 OpenAPI operations  │   BACKEND_URL       │  Warm Glass UI, Nginx)  │
         └────────────┬────────────┘                     └─────────────────────────┘
                      │
         ┌────────────┼────────────────────────┬────────────────────────┐
         ▼            ▼                        ▼                        ▼
  ┌────────────┐┌───────────┐       ┌─────────────────────┐  ┌─────────────────────┐
  │ PostgreSQL ││   Redis   │       │   Offline DuckDB    │  │ Delta Exchange India│
  │ (Supabase/ ││  (broker) │       │ + Gold Parquet/JSONL│  │  REST/WS & NVIDIA   │
  │  Postgres) ││           │       │ (READ_ONLY attaches)│  │       NIM API       │
  └────────────┘└─────┬─────┘       └─────────────────────┘  └─────────────────────┘
                      │
   ┌──────────────────┼──────────────────────┬──────────────────────────┐
   ▼                  ▼                      ▼                          ▼
┌──────────────┐ ┌─────────────────────┐ ┌──────────────────────┐ ┌───────────────────────┐
│ worker       │ │ realtime-worker     │ │ protection           │ │ portfolio-scheduler   │
│ Celery,      │ │ algo_loop (asyncio) │ │ protection_loop      │ │ portfolio_loop        │
│ queue celery │ │ • 1s algo ticks     │ │ • 200ms default poll │ │ • 1m active snapshots │
│ • backtests  │ │ • 2m margin check   │ │ • L2-book exit value │ │ • 1m digest emails    │
│ • sweeps     │ │ • margin-mode sync  │ │ • 429 quota backoff  │ │ • replaces Beat on VM │
└──────────────┘ └─────────────────────┘ └──────────────────────┘ └───────────────────────┘
```

- **Strict Process Isolation:** Heavy DuckDB backtests/sweeps never starve live algo exits or portfolio risk liquidation.
- **Shared HTTP Keep-Alive & Single-Flight Caching:** Concurrent algos share one Delta option-chain download per asset; public L2 order books cache `200 ms` per contract within `<= 30%` of Delta's per-user/IP quota.
- **Docker Heartbeat Health Checks:** `realtime-worker`, `protection`, and `portfolio-scheduler` emit freshness heartbeats inspected by container health checks.

---

## Repository Structure

```
├── README.md, PRD.md, CHANGELOG.md, vercel.json, docker-compose.yml, docker-compose.prod.yml
├── backend/
│   ├── alembic/versions/             # Linear Alembic schema migrations 001–032 (head: 032)
│   ├── app/
│   │   ├── backtesting/              # Hybrid BTC & Gold options straddle simulators, portfolio, reports
│   │   ├── core/                     # Config, DuckDB memory/thread setup, exceptions, logging, auth security
│   │   ├── db/                       # Async SQLAlchemy engine, sessions, advisory locks
│   │   ├── gold/                     # XAUTUSD futures candle engine, indicators, metrics, audit quality
│   │   ├── integrations/             # Delta Exchange India HMAC client + rate-limit/trading-mode guard
│   │   ├── models/                   # 14 ORM tables (User, Session, OTP, Audit, Backtest, Timeline, Algo, Portfolio)
│   │   ├── repositories/             # Shared/owner backtest CRUD, 25 MB guard, run_by attribution, user/strategy repos
│   │   ├── routes/                   # 9 FastAPI routers (ai, algo, auth, backtest, dashboard, gold, portfolio, profile, settings)
│   │   ├── schemas/                  # Pydantic v2 request/response schemas
│   │   ├── services/                 # Algo engine, protection, reconciliation, fee math, NVIDIA NIM, central mailer
│   │   ├── strategies/               # BTC ATM straddle rules, hour validation & fee helpers
│   │   └── workers/                  # algo_loop, protection_loop, portfolio_loop, Celery worker + tasks
│   ├── scripts/                      # Containerized CLIs (gold_data, gold_recorder, sweep_straddle, demo seed, sample emails)
│   └── tests/                        # Pytest unit & PostgreSQL integration tests
├── frontend/
│   └── src/
│       ├── api/                      # 9 typed Axios API modules
│       ├── components/
│       │   ├── backtesting/          # BTC & Gold backtest engines, RunAnalytics, TradeLog, TradeProcessModal, adapters
│       │   ├── forms/                # Reusable settings/param fields (EmailAlertsForm, MarginField, NvidiaNimConfig, PremiumField)
│       │   ├── modals/               # AiAdvisorModal, ProfileModals, confirmation presets
│       │   ├── ui/                   # Calendar, CommandPalette, ConfirmDialog, CustomSelect, EmergencyStop, TradingMode, ThemeSwitch
│       │   └── visuals/              # OptionChainScene strike chart
│       ├── design/                   # Warm Glass UI (Glass.tsx, glass.css, TopNav, Notifications, statusReasons, pages/*.css)
│       ├── motion/                   # GSAP MotionLayer & numeric count-up helper
│       ├── pages/                    # Dashboard, Backtesting, AlgoTrade, Portfolio, PortfolioRisk, Profile, SystemHealth, Auth
│       ├── types/ & utils/           # trading.ts, chartTheme.ts, csv.ts, date.ts, finance.ts
│       ├── main.tsx, App.tsx, navigation.ts, theme.ts, style.css, spatial.css
├── docs/
│   ├── README.md                     # Documentation index
│   ├── architecture/                 # SYSTEM_ARCHITECTURE.md, OPTIONS_BACKTEST_ENGINE.md, GOLD_WORKSPACE.md
│   ├── design/                       # DESIGN_SYSTEM.md + archive-v1/ + archive-21st/
│   ├── operations/                   # DEPLOYMENT_AND_ENVIRONMENTS.md
│   ├── testing/                      # QA plans, audit, discrepancies, API/test catalogs, execution & CI/Gmail guides
│   └── ui-ux/                        # PROGRESS.md + screenshots/
├── deploy/oci/                       # VM bootstrap, Caddyfile, micro/prod compose, deploy.sh, MICRO.md, maintenance/
├── scripts/                          # Root Docker setup/migrate scripts & offline DuckDB archive builders/auditors
├── research/btc_straddle_optimization/ # Multi-phase BTC straddle quant study, configs, scripts, Excel/HTML/MD reports
└── automation-testing/               # Standalone Playwright UI, Pytest API, financial oracle, Locust & 4,032-case matrix QA suite
```

---

## Core Workspace Modules

Top navigation organizes every screen across **Terminal · BTC Backtest · Gold Backtest · BTC Algo · Gold Algo · Positions · Portfolio · History · Risk Center · Settings · Health**. Press **`⌘K` / `Ctrl+K`** anywhere for quick-jump command search, inspect notifications in the header bell, cycle **Light / Dark / System** via the header theme switch, mask monetary values globally with the eye toggle, or manage **Trading Mode** and **Emergency Stop** directly from the top chrome.

### 1. Terminal / Dashboard (`/`, `/dashboard`)
- Live Delta wallet balance, available margin, active positions UPNL, synced PostgreSQL trade statistics (win rate, gross/net P&L, fees), Algo Engine status, sideways spot readiness, interactive `OptionChainScene`, and AI Account Coach modal (`NVIDIA NIM`).
- Public footer spot ticker (`GET /api/dashboard/ticker`) for **BTC** and **Gold (`XAUT`)**.

### 2. Backtesting (`/backtesting`)
Single unified workspace with four asset tabs (XM / MT5 research is opt-in):

| Tab | Route / Query | Engine | Defaults |
|---|---|---|---|
| **BTC Options** | `/backtesting` | Hybrid tick + 1m causal candle ATM straddle (`btc_straddle.py`) | `$1,000` capital · `100` lots/leg · `50x` lev · `17:30 IST` expiry |
| **Gold Options** | `/backtesting?asset=gold-options` (`/gold`, `/gold/backtest` redirect cleanly) | XAUT option straddle (`gold_options_straddle.py`) | `$1,000` capital · `1,000` lots/leg · `50x` lev · `21:30 IST` expiry |
| **Gold Futures** | `/backtesting?asset=gold` | Research-only XAUTUSD perp candle backtester (`gold/engine.py`) | `1m–1d` timeframes · template strategies · spread/slippage/funding |
| **XM / MT5** | `/backtesting?asset=mt5` | Offline USD CFD candle replay (`mt5_research/engine.py`) | Private imported snapshots · explicit lot, spread, commission, swap and margin assumptions · disabled by default |

- **Fee & Fill Model:** Applies Delta India's option schedule (**`1 bp`** of notional capped at **`3.5%` of premium** + **`18% GST`**), observed-premium stop/breakeven/trailing fills (capturing gap-through risk), `disable_tp_on_trailing`, `% Entry` / `Points` / `USD` thresholds, and optional `3x` premium imbalance rebalancing.
- **Shared Runs & Safety Limits:** Saved runs (`MAN-*`, `AUTO-*`, `XAU-*`, `GOLD-*`) are shared across workspace users with **`run_by` creator avatars**, owner-only deletion, a **`25 MB` max run guard** (`HTTP 413` on oversized blobs), and compressed daily `backtest_timelines`.

**XM / MT5 research:** Native Windows read-only data collector, validated Parquet import, dedicated Celery queue and automatically saved private `MT5-*` runs. Local rollout targets the HP i7 / 16 GB Windows + WSL2 installation. Synthetic fixture workflow and actual broker verification steps are in the [MT5 local runbook](docs/mt5/LOCAL_RUNBOOK.md). Multi-broker connections, incremental market data and paper/live MT5 algo drafts are described in the [new MT5 extension runbook](docs/mt5/MULTI_BROKER_LIVE_RUNBOOK.md). Actual live orders require separate activation and native broker verification.

### 3. Algo & Paper Trading (`/algo-trade?asset=btc|gold`)
Unified execution desk for **BTC Options** and **Gold (`XAUT`) Options** ATM short straddles (`/gold/paper` redirects to `?asset=gold`):
- **Execution Modes:** `Paper` (default, bid-priced simulated fills) or `Live` (real Delta Exchange India execution; disabled unless account Trading Mode is `live`).
- **Auto Max Leverage:** Dynamically resolves contract max leverage (`100 / initial_margin_pct`: up to `200x` near BTC expiries, `100x` later expiries & XAUT) using saved leverage only as fallback.
- **Margin-Mode Sync (Best-Effort):** Supports `Portfolio` / `Cross` / `Isolated` (`PUT /v2/users/margin_mode` with `subaccount_user_id`), confirms pre-entry and caches `5 min`; if Delta declines, logs warning and still enters in the account's current mode (never blocks trades). **Gold algos default to `Cross` and disallow `Portfolio`.**
- **Two-Stage Balance & Liquidity Guards:**
  1. **2 min before entry:** Estimates required margin (`2 * lots * contract_value * spot / leverage + entry_fees`) vs wallet balance; logs and sends a single warning email if short.
  2. **At entry window (`+5 min` IST, single attempt/day):** Re-checks balance (`skipped_insufficient_margin` if short), verifies L2 bid depth inside `ENTRY_PRICE_BAND_PCT` (`5%`), submits thinner book first via IOC limit, unwinds single-leg fills reduce-only on failure, tags orders (`dr<cycle>-e|u|x-<product>`), commits cycle `exit_thresholds`, and reconciles missing Delta legs (`reconciled`) after `> 2 min`.
- **Cycle Analytics:** Strategies sort newest-edited first (`edited_at`), with duplicate/pause/evaluate/edit/delete controls, 3-minute Cycle View charts, and internal UUID `strategy_uid`.

### 4. Portfolio & Live Delta Trading (`/portfolio`, `/portfolio/active`, `/portfolio/history`)
- **Daily Ledger (`/portfolio`):** Reconciled balance ledger combining deposits, withdrawals, cashflows, settlements, and fills with clickable day inspection.
- **Active & 1m Intraday Track (`/portfolio/active`):** Realizable UPNL (`best_bid` long / `best_ask` short), live Greeks (`Δ / Θ / ν`), accurate SL vs `take_profit_order` classification, minute-by-minute MTM chart, live Order Ticket, reduce-only close, dual-leg straddle builder (auto-undoing partial leg failure), and on-demand AI trade brief email.
- **History (`/portfolio/history`) & Option Chain:** Filterable synced fills/orders with CSV export, plus live BTC/Gold option chain modal.

### 5. Balance Protection, Trading Modes & Emergency Stop
- **Server-Side Portfolio Protection (`protection_loop.py`):** Polls every **`200 ms`** (`PROTECTION_INTERVAL_MS`, min `150 ms`) within `<= 30%` Delta API quota; liquidates all open positions if **net exit P&L** (walking live L2 order book depth minus round-trip fees) hits hard USD/% capital loss limit or drops below monotonic breakeven/trailing floor (`balance_protection_position_key` resets on position changes).
- **Global Trading Modes (`read_only` / `close_only` default / `live`):** Enforced fail-closed on every mutation in `DeltaClient._authorize`; switching to `live` requires verified personal Delta credentials, typed `ENABLE LIVE TRADING`, and writes `audit_events`.
- **Emergency Stop:** Header **Stop** modal either *pauses algos & cancels entry orders* (preserving SL/reduce-only) or *closes all open positions* (requires typing `CLOSE ALL`).

### 6. Settings, Central Email Service, Risk & Health (`/profile`, `/risk`, `/system-health`)
- **Centralized Mailer (`app/services/mailer.py`):** Sends all OTPs, trade/protection/error alerts, emergency stops, and digests (`15 min`–`7 days` or scheduled IST time) strictly as `Delta Research <info@amitkumartech.in>` via Brevo SMTP (+ Mailjet pre-data fallback). Per-user SMTP is retired (`410 Gone` on `/api/profile/smtp*`, migration `031`).
- **Auth & Credentials:** Email/OTP signup, password reset, Google OAuth, Supabase Auth (PKCE), operator token access, Fernet-encrypted Delta & NVIDIA NIM keys, manual account Margin-Mode switcher, and **Connections** health status.
- **Risk Center (`/risk`) & System Health (`/system-health`):** Exposure/margin summary and DuckDB/integration/worker diagnostics.

---

## Offline Data Archives (`options-data/`) & Gold Data

- **`trades.duckdb`:** `64,818,827` Delta India BTC option ticks across `86,319` contracts (`2024-04-01` -> `2026-11-28`, `0` invalid rows).
- **`delta_candles_1m.duckdb`:** `1,549,379` `.DEXBTUSD` index 1m bars (`2023-12-18` -> `2026-11-28`) + `32,114,713` option trade/mark 1m candles (`13,431` symbols).
- **`deribit.duckdb` / `deribit_daily_usd.duckdb`:** `25,172,584` Deribit BTC option ticks (`2016-11-29` -> `2026-11-28`; daily ATM straddle range `2020-02-04` onward).
- **Combined Archive Totals:** `89,991,411` option ticks and `33,664,092` 1m candles audited in `options-data/completeness_report.json`.
- **Gold Data (`GOLD_DATA_DIR`):** Public `XAUTUSD` 1m candle partitions (`2026-04-17` onward) managed via `python -m scripts.gold_data`, optional external partitions via `gold_external_data`, and live WebSocket tick JSONLs via `gold_recorder`.

---

## API Reference

Interactive OpenAPI docs at `/docs` (`/openapi.json`, `/redoc`). Protected endpoints accept session cookie, bearer token, or `API_TOKEN`.

| Group | Base Path | Endpoints |
|---|---|---|
| **Health** | `/` | `GET /health`, `GET /api/health` |
| **Auth** | `/api/auth` | `GET /session`, `GET /providers`, `POST /signup`, `/verify-email`, `/resend-otp`, `/login`, `/logout`, `/forgot-password`, `/reset-password`, `GET /google/url`, `POST /google/callback`, `/supabase/callback`, `/supabase/pkce` |
| **Profile** | `/api/profile` | `GET\|PUT ""`, `PUT /password`, `/trading-mode`, `GET\|PUT /margin-mode`, `PUT\|DELETE /delta-key`, `/operator-token`, `/nvidia-nim`, `POST\|DELETE /google/link`, `POST /supabase/link`, `/supabase/pkce-link`, `PUT /email-alerts`, `POST /email-alerts/test`, `/email-alerts/digest-now` |
| **Operator Settings** | `/api/settings/delta` | `GET`, `PUT`, `DELETE` (operator token only) |
| **Dashboard** | `/api/dashboard` | `GET /ticker`, `GET /summary`, `POST /ai-insights` |
| **BTC Backtests** | `/api/backtests` | `GET /completeness`, `GET /btc-atm-straddle/dates`, `POST /btc-atm-straddle`, `/entry-reference`, `/day-timeline`, `/summary`, `/sweep`, `GET /saved`, `GET\|DELETE /saved/{id}`, `GET /jobs/{job_id}`, `/jobs/{job_id}/sweep-export` |
| **XM / MT5** | `/api/backtests/mt5` | `GET /status`, `/datasets`, `/datasets/{id}/coverage`, `/templates`, `POST /run`, `GET /jobs/{id}`, `GET /runs`, `GET\|DELETE /runs/{id}`, `GET /runs/{id}/trades` |
| **Gold** | `/api/gold` | `GET /templates`, `GET /backtest/dates`, `POST /backtest`, `GET /backtests`, `GET\|DELETE /backtests/{id}`, `GET /options/straddle-dates`, `GET /options/chain`, `POST /options/straddle-backtest`, `GET /options/{id}/timeline/{day}` |
| **Algos** | `/api/algos` | `GET\|POST ""`, `PUT\|DELETE /{id}`, `POST /{id}/toggle`, `/{id}/evaluate`, `PATCH /{id}/mode`, `GET /cycles/{id}/timeline`, `GET /options-preview`, `POST /emergency-stop` |
| **Portfolio** | `/api/portfolio` | `GET /overview`, `/day/{day}`, `/active`, `/intraday`, `/history`, `POST /active/send-ai-email`, `/track-now`, `/orders`, `/positions/close`, `/straddle`, `PUT\|DELETE /orders/{order_id}` |
| **AI Advisor** | `/api/ai` | `GET /models`, `POST /advise` |

---

## Configuration & Local Development

Copy [`.env.example`](.env.example) to `.env` (never commit `.env`). Core settings include `DATABASE_URL`, `POSTGRES_PASSWORD`, `API_TOKEN`, `AUTH_SECRET`, `DELTA_API_KEY` / `DELTA_API_SECRET`, `OPERATOR_TRADING_MODE` (`close_only` default), `PROTECTION_INTERVAL_MS` (`250` local / `200` Docker), `ENTRY_PRICE_BAND_PCT` (`5`), `GOLD_ENABLED` (`true`), `NEXT_PUBLIC_SUPABASE_*` / `GOOGLE_*`, and `SMTP_*` / `SMTP_FALLBACK_*`.

### Option 1 — Docker Compose (Recommended)
```bash
./scripts/setup.sh
# or
docker compose up -d --build --remove-orphans
```
- UI: `http://localhost:8080` · Swagger API Docs: `http://localhost:8080/docs`
- Apply migrations manually if needed: `./scripts/migrate.sh`

### Option 2 — Running Services Standalone
```bash
# Backend API & linters/tests
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
ruff check . && pytest -q
uvicorn app.main:app --reload --port 8000

# Dedicated loops & Celery worker (separate terminals inside backend/)
python -m app.workers.algo_loop
python -m app.workers.protection_loop
python -m app.workers.portfolio_loop
celery -A app.workers.worker:worker worker -Q celery --concurrency=2

# Frontend dev server & checks
cd frontend
npm ci && npm run dev        # http://localhost:5173 (proxies /api to BACKEND_URL)
npm test && npx tsc --noEmit -p . && npm run build
```

> **Database Safety Caution:** Never run `alembic upgrade` locally while `.env` points `DATABASE_URL` at production Supabase. Validate schema migrations (`001`–`031`) against a disposable local PostgreSQL 17 instance.

---

## Testing & Verification

| Suite | Command | Scope |
|---|---|---|
| **Backend** | `cd backend && ruff check . && pytest -q` | Lint + `206` collected unit/integration tests with mocked exchange |
| **Frontend** | `cd frontend && npm test && npx tsc --noEmit -p . && npm run build` | `13` Node TS tests + TypeScript typecheck + Vite production bundle |
| **QA API & Smoke** | `make -C automation-testing test-smoke` / `test-api` | OpenAPI contracts, security, auth, Hypothesis property & DuckDB checks |
| **QA Financial & Safety** | `make -C automation-testing test-financial` / `test-trading-safety` | Decimal option fee/P&L goldens, stateful fake exchange ledger |
| **QA Browser (Playwright)** | `make -C automation-testing test-ui` / `test-cross-browser` | Page objects, E2E safety workflows, Axe WCAG accessibility, `360px–1920px` responsive checks |
| **Backtest Matrix** | `make -C automation-testing backtest-preview` / `backtest-smoke` | Validates `4,032` (`24 × 24 × 7`: `1,932` valid / `2,100` negative) straddle combinations |
| **QA Reporting** | `make -C automation-testing test-reporting report-generate` | Results aggregation, charts, Allure HTML & Gmail report preview |

See [`docs/testing/TEST_EXECUTION_GUIDE.md`](docs/testing/TEST_EXECUTION_GUIDE.md) and [`docs/testing/FINAL_IMPLEMENTATION_REPORT.md`](docs/testing/FINAL_IMPLEMENTATION_REPORT.md) for detailed results and CI configuration.

---

## HP local deployment and MT5

The optional MT5 override is `deploy/mt5.compose.yml`. Follow the [local setup and rollback instructions](docs/mt5/LOCAL_RUNBOOK.md) and [verification report](docs/mt5/IMPLEMENTATION_REPORT.md) for the existing HP and Oracle releases. Both are enabled for private synthetic fixture testing; new installations remain disabled by default.

## Production Deployment (Oracle Cloud Infrastructure)

Deployment manifests live in `deploy/oci/` (documented in [`deploy/oci/MICRO.md`](deploy/oci/MICRO.md) and [`docs/operations/DEPLOYMENT_AND_ENVIRONMENTS.md`](docs/operations/DEPLOYMENT_AND_ENVIRONMENTS.md)):

```bash
OCI_HOST=ubuntu@<vm-ip> SSH_KEY=~/.ssh/<key> \
  COMPOSE_FILE=deploy/oci/docker-compose.micro.yml \
  bash deploy/oci/deploy.sh
```
- Builds `frontend/dist` locally on the workstation/runner before syncing (`Dockerfile.prebuilt` avoids OOM building Vite on the 1 GB VM).
- Set `OCI_USE_REMOTE_DATA=1` in CI to preserve server-side `.env` and `options-data/` DuckDB archives.
- Production deploys from GitHub Actions (`deploy-oci.yml`) are manual `workflow_dispatch` gated on green `ci-pr.yml` and `security-testing.yml` runs for the exact `HEAD` commit.

---

## Safety Defaults

- **Accounts start in `close_only`:** New users cannot open live positions until personal Delta keys are verified and `ENABLE LIVE TRADING` is explicitly confirmed.
- **New algos default to `Paper` and Inactive:** No strategy enters live trades without explicit activation.
- **Protection stays active server-side:** `protection` and `realtime-worker` enforce hard loss limits, trailing profit locks, and cycle exits even when browsers are closed.

### Delta Neutral
Open `/delta-neutral` for BTC or Gold same-day options, historical replay and paper or explicitly authorized live strategies. See [Delta Neutral strategy guide](docs/DELTA_NEUTRAL.md).
