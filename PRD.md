# Product Requirements Document (PRD)

Production scope follows [the two-host architecture](docs/architecture/SPLIT_APPS.md) and [Design.md](Design.md). HP ranks replay strategies and lets the user apply supported values without starting a run. Trading and broker connections run on Oracle.
## Delta Research — BTC & Gold Options Backtesting, Algo Trading & Live Portfolio Platform

**Version:** 2.0  
**Date:** December 17, 2026  
**Repository:** `algo-trading-platform`  
**Production URLs:** Algo Trading: `https://algo.amitkumartech.in` · Backtesting: `https://backtest.amitkumartech.in`  
**Documentation Hub:** [docs/README.md](docs/README.md)

---

## 1. Executive Summary & Product Vision

**Delta Research** is an end-to-end quantitative research, hybrid options backtesting, automated straddle execution, and server-side live portfolio risk-management platform built for **Delta Exchange India** traders trading **BTC options** and **Gold (`XAUT`) options** (plus research-only **Gold `XAUTUSD` perpetual futures**).

Systematic crypto and metals options traders typically face three fragmented workflows:
1. **Unrealistic backtests** that rely solely on coarse 1-minute candles, fill stops at ideal prices rather than gapped market premiums, omit GST/commission caps, or miss historical coverage across volatility regimes.
2. **Manual execution overhead** when running intraday and overnight ATM short straddles with sideways spot filters, dynamic leg leverage, two-leg liquidity verification, and multi-stage trailing profit locks.
3. **Portfolio-level risk blind spots**, where exchange-level per-leg stop orders do not protect combined account drawdown or liquidate across live L2 order-book depth.

Delta Research unifies research and live automation in one web application backed by **89.99M+ historical option trade ticks** and **33.66M+ 1-minute candles** in read-only DuckDB archives, **PostgreSQL (Supabase / self-hosted Postgres 17)** persistence across **14 ORM entities** (`Alembic 001–031`), isolated always-on asyncio trading & balance-protection processes, a **Celery + Redis** research worker, **NVIDIA NIM** AI coaching, central **Brevo/Mailjet** email delivery, and fail-closed **Delta Exchange India** REST/HMAC execution.

---

## 2. Target Personas & User Roles

| Persona | Description | Primary Workflows |
|---|---|---|
| **Systematic Options Trader** | Trades BTC and Gold (`XAUT`) ATM short straddles on Delta Exchange India via Email or Google Sign-In. | Backtests strategies across multi-year regimes, reviews shared saved runs (`run_by` attribution), deploys paper/live automated algos, monitors live 1-minute MTM P&L, and enforces L2-book portfolio balance protection. |
| **Workspace Operator** | Self-hosted admin/operator accessing the platform via `API_TOKEN` (`OPERATOR_TRADING_MODE` env control). | Runs offline research and DuckDB audits, monitors system health, manages shared archive coverage, and tests flows without personal user credentials. |

---

## 3. System Architecture & Tech Stack

Detailed architecture specifications live in [`docs/architecture/SYSTEM_ARCHITECTURE.md`](docs/architecture/SYSTEM_ARCHITECTURE.md) and [`deploy/oci/MICRO.md`](deploy/oci/MICRO.md).

- **Frontend:** React 18, TypeScript, Vite 6, TanStack React Query v5, Axios, Recharts, GSAP animations (`MotionLayer`), Warm Glass design system (`frontend/src/design/`), organized under `pages/`, `components/{backtesting,forms,modals,ui,visuals}/`, `api/`, `utils/`, `types/`. Served behind Nginx (`127.0.0.11` Docker DNS resolution + auth rate limiting).
- **Backend API:** FastAPI (Python 3.12+ / 3.13, async ASGI), Pydantic v2 schemas, SQLAlchemy 2.0 (`asyncpg`, `NullPool` / optional pooled loop connections), `9` routers exposing **`86`** OpenAPI methods plus `/health` and `/api/health`.
- **Database:** PostgreSQL 17 (or Supabase PostgreSQL with PgBouncer-compatible `statement_cache_size=0`), Alembic linear migrations **`001`–`031`**, **`14`** ORM tables.
- **Process-Isolated Workers & Loops:**
  - `realtime-worker` (`python -m app.workers.algo_loop`): 1-second asyncio execution loop evaluating active BTC & Gold options straddles, pre-entry margin checks, margin-mode sync, and heartbeat file updates.
  - `protection` (`python -m app.workers.protection_loop`): always-on portfolio balance-protection loop polling every `PROTECTION_INTERVAL_MS` (`200 ms` Compose default / `250 ms` `.env.example`, floor `150 ms`) using live L2 order-book depth exit valuation and per-user rate-quota budgeting (`<= 30%` of Delta quota + HTTP `429` backoff).
  - `worker` (`celery -A app.workers.worker:worker`): `celery` queue running async BTC backtests, parameter sweeps, Gold perpetual/options queued runs (`LOW_MEMORY_MODE`), and `.csv.gz`/JSON file exports (`--pool=solo` on 1 GB micro VM; embedded Beat in full Compose).
  - `portfolio-scheduler` (`python -m app.workers.portfolio_loop`): dedicated 60-second asyncio loop on OCI micro deployments replacing Celery Beat for 1-minute portfolio tracking (`_track_all_accounts`) and scheduled email digests (`digests`).
  - `gold-recorder` (`python -m scripts.gold_recorder --symbol XAUTUSD`): opt-in `gold` Compose profile capturing forward-only public WebSocket ticks into append-only hourly JSONL files.
- **Historical Market Data Store:** Read-only DuckDB archives (`trades.duckdb`, `delta_candles_1m.duckdb`, `deribit.duckdb` / `deribit_daily_usd.duckdb`) supplemented by live `live_option_candles_1m` bars in PostgreSQL and Gold Parquet snapshots under `GOLD_DATA_DIR`.
- **External Integrations:** Delta Exchange India REST/HMAC-SHA256 & WebSocket (`https://api.india.delta.exchange`), NVIDIA NIM OpenAI-compatible AI API, Google OAuth & Supabase Auth (incl. PKCE), Brevo SMTP + Mailjet fallback.
- **Infrastructure & CI/CD:** Local Docker Compose, OCI 1 GB Micro VM (`deploy/oci/docker-compose.micro.yml` + Caddy automatic HTTPS + maintenance page), and 6 GitHub Actions QA/security/deployment workflows (`.github/workflows/`).

---

## 4. Functional Requirements

### 4.1 Authentication, User Profiles & Encrypted Vault (`/profile`, `/api/auth/*`, `/api/profile/*`)
- **FR-1.1 Multi-Mode Authentication:** Support email/password signup with 6-digit OTP email verification (atomic OTP attempt tracking), resend OTP, forgot/reset password (revoking prior `user_sessions`), Google OAuth, Supabase OAuth + PKCE (`verify-email`, `/google/callback`, `/supabase/callback`, `/supabase/pkce`), and Workspace Operator Token login (`Authorization: Bearer <API_TOKEN>`).
- **FR-1.2 Trading Defaults:** Persist per-user timezone (`Asia/Kolkata` default), display currency (`USD` / `INR`, fixed UI display conversion `1 USD = 85 INR`), default lot size (`100` BTC, `1000` Gold default in backtests/algos), default capital, default leverage, margin mode, expiry mode, entry/exit IST times, fee bps, and structured SL/TP (`percent` or `points`) defaults.
- **FR-1.3 Encrypted Credential Storage:** Encrypt per-user **Delta Exchange India** (`api_key`, `api_secret`) and **NVIDIA NIM** (`api_key`, `model`) credentials at rest via Fernet (`AUTH_SECRET`); verify Delta credentials before saving and expose only masked key hints (e.g., `L5tL••••FF3w`) in API responses.
- **FR-1.4 Balance Visibility Masking:** Global header eye toggle (`BalanceVisibility`) masks USD/INR balances and P&L values across Dashboard, Portfolio, Backtesting, and Settings views while preserving animations safely without revealing underlying figures.

### 4.2 Dashboard & AI Account Coach (`/`, `/dashboard`, `/api/dashboard/*`)
- **FR-2.1 Account & Trading Snapshot:** Display live Delta wallet balance, available margin, unrealized P&L, open position count, synced PostgreSQL trade history count/win-rate/gross & net P&L/fees, active Algo Engine summary, and public footer market ticker (`GET /api/dashboard/ticker` — BTC & Gold spot).
- **FR-2.2 Sideways Market & Chain Snapshot:** Compute real-time BTC and Gold spot prices, 2-hour sideways move percentage, active ATM strike, combined straddle mark price, and interactive `OptionChainScene` call/put bar breakdown.
- **FR-2.3 Persisted Trade History:** Synchronize and store historical Delta Exchange India fills (`delta_trade_records`) in PostgreSQL for fast dashboard stats, win-rate tracking, and AI coaching.
- **FR-2.4 AI Account Coach:** Opening **AI Advisor** on Dashboard (`POST /api/dashboard/ai-insights`) sends portfolio state and saved PostgreSQL trade history to the user's configured NVIDIA NIM model, returning `HOLD` / `CLOSE` recommendations for open positions, recurring mistake patterns, and risk observations.

### 4.3 Manual Backtest Engine (`/backtesting`, `/api/backtests/btc-atm-straddle*`)
- **FR-3.1 Hybrid Tick + 1m Candle Replay:**
  - Select ATM strikes using `.DEXBTUSD` 1-minute index closes (`spot_at`), falling back to put-call-parity median when index bars are absent.
  - Replay using real trade ticks first and bridge missing buckets or silent legs (`>= 2 min` lull) using strictly causal 1-minute option candles (`open` at minute boundary or closed bar `<= t`, preferring `trade` over `mark`). Tag every trade with `data_source` (`ticks`, `hybrid`, `candles_1m`).
- **FR-3.2 Strategy & Cost Parameters:**
  - Support date ranges backed by DuckDB coverage (`ReplayCalendar` status dots, valid intraday/overnight rules around `17:30 IST` BTC expiry / `21:30 IST` Gold expiry), weekday filters, lot size, starting capital (`$1,000` UI default), leverage (`50x` default, up to `200x`), Stop Loss & Take Profit (`% Entry` default, `points`, or `USD`), breakeven & trailing SL parameters (`disable_tp_on_trailing`), combined max USD exit cap, Delta option fee schedule (`1 bp` of notional capped at `3.5%` of premium + `18% GST`), slippage points, and `3x` premium-imbalance rebalancing.
- **FR-3.3 Analytics & Persistence:**
  - Output Gross & Net P&L (`USD` / `INR`), ROI %, annualized Sharpe ratio, profit factor, win rate, max drawdown, win/loss streaks, monthly breakdown, equity curve, per-day trade table, and 3-minute cycle process modal (`POST /api/backtests/btc-atm-straddle/day-timeline`).
  - Persist runs (`MAN-*`, `AUTO-*`, `XAU-*`) in PostgreSQL (`/api/backtests/saved`) with **shared read visibility across workspace users**, **`run_by` creator attribution** (`name`, `avatar_url`), **creator-only delete** (`DELETE /api/backtests/saved/{id}`), **`25 MB` max save/open size guard** (`HTTP 413` on oversized blobs), and on-demand gzipped daily `backtest_timelines` on micro/long runs.

### 4.4 Backtest Automation & Parameter Sweeps (`/api/backtests/btc-atm-straddle/sweep`, `/api/backtests/jobs/*`)
- **FR-4.1 Multi-Range Parameter Sweep:** Sweep entry/exit IST time grids (`step` minutes) and stop configurations asynchronously via `POST /api/backtests/btc-atm-straddle/sweep` (queued on Celery `worker` or local thread fallback; validated across the 4,032-case QA matrix `24 x 24 x 7`). *(Note: dedicated `/automation` UI route was consolidated into the unified `/backtesting` workspace while backend sweep & export APIs remain active.)*
- **FR-4.2 Ranking, Export & Handoff:** Rank grid combinations cleanly and support async gzipped CSV download (`GET /api/backtests/jobs/{job_id}/sweep-export`, `24h` retention on shared `backtest_exports` volume in `LOW_MEMORY_MODE`).

### 4.5 Algo Trade Engine (`/algo-trade?asset=btc|gold`, `/api/algos/*`)
- **FR-5.1 Strategy Configuration:**
  - Create, edit, duplicate, toggle active/paused, switch `Paper`/`Live` mode (`PATCH /api/algos/{id}/mode`), manually evaluate (`POST /api/algos/{id}/evaluate`), and delete hedged ATM short-straddle strategies for **BTC Options** and **Gold (`XAUT`) Options**:
    - Expiry Cycle (`Daily 0DTE`, `Next Day`, `Weekly`), IST entry/exit times, `exit_next_day`, active weekdays
    - Lots per leg (`100` BTC / `1,000` Gold default), **auto max leverage per leg** (`100 / initial_margin_pct` from product metadata, falling back to saved leverage)
    - **Margin Mode** (`Portfolio`, `Cross`, `Isolated`; BTC defaults to `Portfolio`, **Gold defaults to `Cross` and disallows `Portfolio`**)
    - Sideways spot filter (`max_spot_move_pct`), minimum combined premium (`USD`), combined SL/TP (`% Entry`, `Points`, `USD`), breakeven activation & fee-aware profit buffer, trailing SL activation & peak offset (`%` or `USD`), and optional `disable_tp_on_trailing`
    - Internal backend-only UUID (`strategy_uid`, migration `028`) and user-edit timestamp ordering (`edited_at`, newest first, migration `029`).
- **FR-5.2 Performance Visualization & Cycle History:**
  - Render combined and per-strategy equity curves across selectable windows (`All`, `7d`, `30d`, etc.), win rate, average win/loss, profit factor, and net P&L.
  - Persist every trade cycle (`algo_trade_cycles`) with recorded entry/exit thresholds (`exit_thresholds`, migration `027`; legacy cycles show `~` estimates), capital start/end/return %, combined entry/exit premiums, gross/fees/net P&L, serialized orders, and inspectable 3-minute timeline modal (`GET /api/algos/cycles/{cycle_id}/timeline`).
  - Provide chronological `algo_execution_logs` (collapsed by default in UI) and module-aware AI optimization advisor.
- **FR-5.3 Live Execution Safety:**
  - **Cycle Leg Isolation:** Live algos evaluate and close strictly their own open cycle's `call_symbol` and `put_symbol` legs (`_cycle_positions`); manual or other algos' positions never affect decisions or get closed.
  - **Single-Attempt Daily Entry & Locking:** Entry window is `entry_time` through `+5 min` IST once per day, protected by per-algo Postgres advisory locks (`try_xact_lock`). Commit open cycle intent *before* submitting orders; zero-fill retries were expressly removed (one attempt per day, commit `dcb8fff`).
  - **Two-Leg Liquidity & Failure Unwind:** Both books must show sufficient bid depth inside `ENTRY_PRICE_BAND_PCT` (`5%` default below mark). Thinner book executes first via IOC limit; if either leg fails or times out uncertainly, filled legs are immediately flattened reduce-only, the cycle marks `error`, an *Entry Failed* email sends, and no automatic retry occurs that day.
  - **2-Min Pre-Entry Balance Check & Margin-Mode Sync:** 1–2 minutes before entry, the engine selects the target straddle, computes `lots * contract_value * spot / leverage + entry_fees` vs available wallet balance, and logs/emails once if short. At entry time, insufficient balance skips the day (`skipped_insufficient_margin`) without placing orders. Account margin-mode sync (`PUT /v2/users/margin_mode` with `subaccount_user_id`, 5-min confirmed cache) runs pre-entry and at entry on best-effort basis and never blocks entry (`Margin Mode` status appears in every algo email). Missing exchange legs after `> 2 min` reconcile cleanly (`reconciled`) using last MTM P&L.

### 4.6 Portfolio & Live Delta Trading (`/portfolio*`, `/api/portfolio/*`)
- **FR-6.1 Overview (`/portfolio`):** Reconciled daily balance ledger (`portfolio_daily_snapshots`) combining deposits, withdrawals, cashflows, settlements, fees, and synced fills, with clickable day inspection (`GET /api/portfolio/day/{day}`).
- **FR-6.2 Active & 1m Track (`/portfolio/active`):**
  - Display live Delta positions (`active_trade_snapshots` indexed `(owner_key, sampled_at)`), entry/mark prices, **Delta-accurate realizable Unrealized P&L** (`best_bid` for long, `best_ask` for short, falling back to `mark_price`), Portfolio-Margin-aware margin, expiry countdown, entry timestamp/spot metadata, and live Greeks (`Delta / Theta / Vega`).
  - Plot 1-minute intraday realized + open MTM equity curve (`Current Day Progress`), High/Low MTM extremes, active Delta SL vs TP orders (never mislabeling `take_profit_order`), and on-demand AI trade brief email (`POST /api/portfolio/active/send-ai-email`).
- **FR-6.3 Trade History (`/portfolio/history`):** Filterable fills & order ledger (`start_date`, `end_date`, `symbol`, `side`, `contract_type`) with CSV export (`GET /api/portfolio/history`).
- **FR-6.4 Option Chain & Live Order Ticket (`/portfolio/active`, `/algo-trade` Option Chain modal):** Live BTC/Gold option chain (`GET /api/algos/options-preview`, `/api/gold/options/chain`), Market/Limit order placement (`POST /api/portfolio/orders`), order edits/cancels, reduce-only single closes (`POST /api/portfolio/positions/close`), and guarded dual-leg manual straddles (`POST /api/portfolio/straddle`) that undo an accepted leg on partial failure. Indeterminate exchange responses surface reconciliation guidance in the UI.

### 4.7 Portfolio Balance Protection & Trailing Stop Loss
- **FR-7.1 Hard Combined Loss Limit:** Monitor combined open positions every **`200 ms` (`PROTECTION_INTERVAL_MS`, floor `150 ms`)** inside `protection_loop.py` concurrently across accounts (`<= 30%` Delta API quota share + per-IP public book cache + HTTP `429` pause until `X-RATE-LIMIT-RESET`). Evaluates **net exit P&L** by walking live L2 order-book depth for the held position size minus estimated round-trip fees (`finance_math.book_exit_price`). Supports both USD and percentage of daily capital (`balance_protection_max_loss_unit`). If `net_exit_pnl <= -limit`, closes all open positions cleanly.
- **FR-7.2 Portfolio Breakeven & Trailing Stop Loss:** Operates at portfolio monitor level without modifying Delta orders. When combined P&L exceeds activation threshold (`% of TP` or `USD`), persists `balance_protection_peak_pnl_usd` and locks `locked_floor_usd = max(breakeven_target, peak_pnl - trail_offset, prev_floor)` monotonically. Peak/floor track `balance_protection_position_key` (`symbol:size` set) and automatically reset when open positions change so stale floors never liquidate new positions.

### 4.8 NVIDIA NIM AI Advisor (`/api/ai/*`, `AiAdvisorModal`)
- **FR-8.1 Context-Aware Modal Advisor:** Opening **AI Advisor** from Dashboard, Backtesting, Algo Trading, or Portfolio queries `GET /api/ai/models` / `POST /api/ai/advise` using the user's encrypted NIM key and chosen model (default `nvidia/nemotron-3-ultra-550b-a55b`), rendering structured risk/return analysis and follow-up Q&A.

### 4.9 Email Notifications, Safety Modes & System Views
- **FR-9.1 Central Email Notification Service:** One server-managed mailer (`app/services/mailer.py`) dispatches all OTPs, action alerts (algo entry/exit/failure/reconcile, balance protection close, emergency stop, manual orders), and scheduled AI digests (`15 min`–`7 days` or fixed `digest_time_ist`, default `09:00 IST`) strictly as `Delta Research <info@amitkumartech.in>` via Brevo SMTP + optional Mailjet pre-data fallback. Users control alert opt-in and digest timing (`PUT /api/profile/email-alerts`, `POST /api/profile/email-alerts/test`, `POST /api/profile/email-alerts/digest-now`); retired `/api/profile/smtp*` routes return `410 Gone`.
- **FR-9.2 Legacy Modules & Retired Routes:** Earlier standalone `/journal`, `/automation`, `/option-buying`, `/data-explorer`, `/compare`, and `/testing` pages were retired or consolidated into `/backtesting` and `/portfolio`; automation parameter sweeps remain available through backend endpoints, while `/journal` has no active router or UI route.
- **FR-9.3 Risk Center (`/risk`), System Health (`/system-health`) & Safety Controls:**
  - **Trading Mode Switch** (`read_only`, `close_only` default, `live`; `disconnected` if no Delta key) enforced fail-closed inside `DeltaClient._authorize` on every mutation (re-read from DB every call; reduce-only protective closes succeed even if mode lookup errors; enabling `live` requires verified user Delta key + typed `ENABLE LIVE TRADING` + `audit_events` row).
  - **Emergency Stop** (`POST /api/algos/emergency-stop`) accessible from header on every page: *Pause algos & cancel entry orders* (never cancelling protective reduce-only orders) or *Also flatten all open positions* (requires typing `CLOSE ALL`), waiting for any in-flight algo tick, logging audit events, and emailing failure/summary reports.
  - **System Health (`/system-health`) & Risk Center (`/risk`):** Show execution permissions, Delta connectivity, DuckDB coverage (`GET /api/backtests/completeness`), net portfolio Greeks/margin exposure, and worker status.

### 4.10 Gold (`XAUT` / `XAUTUSD`) Backtesting, Market Data & Execution (`/gold*`, `/backtesting?asset=gold*`, `/algo-trade?asset=gold`, `/api/gold/*`)
- **FR-10.1 Instrument & Public Market Data:** Verified `XAUTUSD` contract spec and full available 1-minute history (`trade`, `mark`, `funding`, `index` since `2026-04-17`) fetched via `python -m scripts.gold_data sync|snapshot|audit` into immutable SHA-checksummed Parquet snapshots with per-day gap classification (`no_trades` vs `unknown`), plus forward-only public WebSocket tick recording (`python -m scripts.gold_recorder --symbol XAUTUSD`).
- **FR-10.2 Gold Perpetual Futures & Gold Options Backtesting:**
  - **Gold Futures (`/backtesting?asset=gold`):** Deterministic causal candle simulation (`POST /api/gold/backtest`) over local snapshots with strategy templates, spread, slippage, taker fees + `18%` GST, estimated funding, sizing modes, `100,000`-bar cap in `LOW_MEMORY_MODE`, shared file-backed saved runs (`GOLD-*`), and CSV/chart export. **Futures remain strictly research-only.**
  - **Gold Options (`/backtesting?asset=gold-options`, `/gold` & `/gold/backtest` redirect cleanly):** Short ATM straddle simulation (`POST /api/gold/options/straddle-backtest`, `21:30 IST` settlement, `1,000` default lots/leg, `5m`/`1m` bars) sharing the unified backtest analytics, daily compressed `backtest_timelines`, AI strategy selection with reviewed form filling, and shared `backtests` library (`XAU-*`).
- **FR-10.3 Gold Options Paper & Live Algo Execution (`/algo-trade?asset=gold`):** Unified Algo Engine supports **Gold (`XAUT`) Options Straddles** in both **Paper** (default) and **Live** modes (`/gold/paper` redirects cleanly to `/algo-trade?asset=gold`), defaulting to **Cross** margin (Portfolio margin blocked in UI/API) with shared safety guards, cycle isolation, pre-entry margin checks, and email alerts. Live Gold Perpetual Futures execution remains out of scope.

### 4.11 XM / MetaTrader 5 historical research (v2.1 addendum)

The existing Backtesting workspace adds `/backtesting?asset=mt5` as its fourth asset. `MT5_ENABLED=false` remains the release default. The target local hardware is the HP Intel Core i7 with 16 GB RAM and the existing application deployment. The implementation uses a Windows-native read-only collector, immutable Parquet snapshots, offline USD bid-chart CFD replay (fixed lots, buy-and-hold or EMA crossover), explicit historical cost and margin assumptions, an isolated Celery research queue and private saved `MT5-*` results in the existing database. Existing Delta modules retain their existing behavior.

Acceptance is tracked against FR-11.1–11.9 in the [MT5 PRD addendum](docs/mt5/01_PRD_ADDENDUM.md) and the [implementation report](docs/mt5/IMPLEMENTATION_REPORT.md). Fixture behavior and local regression evidence are available, while actual XM account, broker data, HP deployment and live-loop performance validation are release gates. Genuine ticks, automatic sync, advisor integration, sweeps and walk-forward research are later phases. The later multi-broker extension introduces separately gated MT5 paper and live EMA algo capability. Real order execution remains disabled until native demo/broker verification and explicit activation are complete.

---

## 5. Non-Functional Requirements

- **NFR-1 Exchange Calculation Parity & Fill Realism:** Option unrealized P&L matches Delta Exchange India's UI (`best_bid` long / `best_ask` short, fallback `mark_price`, `contract_value = 0.001`), option fees follow `1 bp` capped at `3.5%` of premium + `18% GST` (with live `taker_commission_rate` overrides), backtest stops fill at observed gap-through premiums, and `take_profit_order` triggers are classified accurately.
- **NFR-2 Responsive Warm Glass UI/UX:** Consistent Warm Glass design (`frontend/src/design/`), single tri-state theme toggle (`light` / `dark` / `system`, default `system`), `⌘K / Ctrl+K` `CommandPalette`, portal-rendered confirmation dialogs, and zero horizontal overflow across desktop (`>= 1024px`), tablet (`768px`), and mobile (`360px–430px`) viewports (`minmax(0, 1fr)` grids, wrapping toolbars).
- **NFR-3 Worker Isolation, Quota & Low-Memory Reliability:** Async SQLAlchemy (`NullPool` for PgBouncer/Supabase API compatibility, persistent pool in loops), strict separation of `celery` research vs `realtime-worker` (`1s`), `protection` (`200 ms`), and `portfolio-scheduler` (`60s`), `25 MB` backtest open/save guard, per-asset single-flight option-chain downloads, and Delta API polling capped at `<= 30%` of the `20,000 units / 5 min` limit with HTTP `429` pause.
- **NFR-4 Security & Auditability:** Encrypted exchange & AI keys at rest, fail-closed `DeltaClient._authorize`, `audit_events` logging for trading mode, margin mode, and emergency stops, session revocation on password reset, verified-email OAuth linking guards, Caddy TLS edge, and Nginx auth rate-limiting.

---

## 6. Success Metrics & Implemented Terminal Notes

- **Data Fidelity:** `0` invalid rows in `trades.duckdb` (`64.81M+` ticks), `0` duplicate `trade_id`s in `deribit.duckdb` (`25.17M+` ticks), `100%` branch match on financial oracle Decimal parity tests, and `< 1%` UPNL variance vs Delta Exchange India UI.
- **Protection & Execution Latency:** Portfolio balance protection runs at `200 ms` default (`150 ms` min floor) in an isolated asyncio process alongside `1s` algo ticks and passes Docker heartbeat checks continuously.
- **Build, Quality & Deployment Health:** Zero ruff/TypeScript/Vite build errors, passing backend unit/integration & frontend test suites, verified Alembic `031->030->031` Postgres migrations, and `HTTP/2 200` `/health` + `/api/health` on `https://algo.amitkumartech.in` and `https://backtest.amitkumartech.in`.
- **Implemented Terminal Interactions & Docs:** Workspace navigation (`Terminal`, `BTC Backtest`, `Gold Backtest`, `BTC Algo`, `Gold Algo`, `Positions`, `Portfolio`, `History`, `Risk Center`, `Settings`, `Health`) supports `Ctrl/Cmd+K` search, table density settings, CSV/chart downloads, and shared strategy defaults. Comprehensive engineering, design, operations, and QA verification artifacts live in [`docs/`](docs/README.md) (`docs/ui-ux/PROGRESS.md`, `docs/testing/FINAL_IMPLEMENTATION_REPORT.md`, `automation-testing/`).

### Delta Neutral options strategy

The dedicated Delta Neutral workspace supports BTC and XAUT same-day short calls and puts. Select observed absolute delta closest to 0.25, or explicitly use observed premium matching if Greeks are unavailable. When the higher executable buyback premium is at least three times the lower, close the lower only when net profitable and sell the same-side replacement closest to the remaining live absolute delta. Repeat when the ratio rearms below three. Support historical candles or imported snapshots, paper execution and permission-gated live IOC execution. Require a cycle stop loss, preserve exchange-side trading permissions, and surface ambiguous fills for manual reconciliation.
