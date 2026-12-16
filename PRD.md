# Product Requirements Document (PRD)
## Delta Research — BTC Options Backtesting, Algo Trading & Live Portfolio Platform

**Version:** 1.0  
**Date:** November 30, 2026  
**Repository:** `algo-trading-platform`  
**Production URL:** `https://algotradedelta.duckdns.org`

---

## 1. Executive Summary & Product Vision

**Delta Research** is an end-to-end quantitative research, hybrid options backtesting, automated straddle execution, and live portfolio risk-management platform built for **Delta Exchange India** BTC options traders.

Retail and systematic crypto options traders typically face three fragmented workflows:
1. **Unrealistic backtests** that rely solely on coarse 1-minute candles or lack historical coverage across market regimes.
2. **Manual execution overhead** when running intraday/overnight ATM short straddles with sideways market filters and trailing stops.
3. **Portfolio-level risk blind spots**, where Delta Exchange's native per-leg SL/TP orders do not protect combined portfolio drawdown or lock in combined portfolio profits across multiple open legs.

Delta Research unifies these into one cohesive web application backed by **89.99M+ historical option trade ticks**, **33.66M+ 1-minute candles**, **PostgreSQL (Supabase)** persistence, **Celery** background workers, **NVIDIA NIM** AI coaching, and live **Delta Exchange India** REST API execution.

---

## 2. Target Personas & User Roles

| Persona | Description | Primary Workflows |
| :--- | :--- | :--- |
| **Systematic Options Trader** | Trades BTC ATM short straddles and hedged option spreads on Delta Exchange India. | Backtests strategies across multi-year regimes, runs parameter sweeps, deploys automated algos, monitors live 1m P&L, and enforces portfolio-level trailing balance protection. |
| **Workspace Operator** | Self-hosted admin/operator accessing the platform with `API_TOKEN`. | Runs offline research, audits DuckDB archives, tests strategies without creating a separate user account. |

---

## 3. System Architecture & Tech Stack

- **Frontend:** React 18, TypeScript, Vite, TanStack React Query, Recharts, custom accessible UI controls (`CustomSelect`, `TimePicker`, `Calendar`), served via Nginx.
- **Backend API:** FastAPI (Python 3.12, async ASGI), Pydantic v2 schemas, SQLAlchemy 2.0 (async `asyncpg`).
- **Database:** PostgreSQL (Supabase) with Alembic migrations (`001`–`020`).
- **Task Queue & Scheduler:** Celery + Redis broker/backend, with two workers: `worker` (queue `celery`: backtests, sweeps, exports) and `realtime-worker` (queue `realtime`, runs Celery Beat: `run-active-algos-1s` every 1s, `track-active-portfolio-1m` and `send-scheduled-digests-1m` every 60s). Balance protection runs in a separate always-on `protection` asyncio process every 250 ms.
- **Historical Market Data Store:** DuckDB (`trades.duckdb`, `delta_candles_1m.duckdb`, `deribit.duckdb`) attached in `READ_ONLY` mode.
- **External Integrations:**
  - **Delta Exchange India REST API** (HMAC-SHA256 signed requests for balances, margined positions, open/stop orders, fills, option chain, order placement/cancellation, and position closing).
  - **NVIDIA NIM API** (configurable models, defaulting to `nvidia/nemotron-3.5-bolt-e4b`).
  - **Google OAuth / Supabase Auth** (one-click sign-in and account linking).
- **Infrastructure & Deployment:** Docker Compose (local + `deploy/oci/docker-compose.micro.yml` on Oracle Cloud Infrastructure with Caddy automatic HTTPS).

---

## 4. Functional Requirements

### 4.1 Authentication, User Profiles & Encrypted Vault (`/profile`, `/api/auth/*`, `/api/profile/*`)
- **FR-1.1 Multi-Mode Authentication:** Support Email/Password signup with OTP email verification, Password Reset, Google OAuth / Supabase Auth callback, and Operator Token login.
- **FR-1.2 Trading Defaults:** Persist per-user timezone (default `Asia/Kolkata`), preferred display currency (`USD` / `INR`), default lot size (`100`), default capital (`$100`), and default Stop Loss / Take Profit thresholds (`%` or `points`, defaulting to `%`).
- **FR-1.3 Encrypted Credential Storage:** Encrypt per-user **Delta Exchange India** (`api_key`, `api_secret`) and **NVIDIA NIM** (`api_key`, `model`) credentials at rest; expose only masked key hints in API responses.
- **FR-1.4 Balance Visibility Masking:** Provide a global UI toggle (`eye` button) to mask sensitive USD/INR wallet balances and P&L figures across Dashboard and Portfolio views.

### 4.2 Dashboard & AI Account Coach (`/`, `/dashboard`, `/api/dashboard/*`)
- **FR-2.1 Account & Trading Snapshot:** Display live Delta wallet balance, available margin, active trades unrealized P&L, open position count, synced PostgreSQL trade history count/win-rate/net P&L/fees, and active Algo Engine summary.
- **FR-2.2 BTC Sideways & Hedge Readiness:** Compute real-time BTC spot price, recent move percentage vs configured sideways threshold, and live combined ATM straddle mark price.
- **FR-2.3 Persisted Trade History:** Automatically sync and display historical Delta Exchange trades from PostgreSQL.
- **FR-2.4 AI Account Coach:** On clicking **AI Coach / Analyze**, open a pop-up modal (`AiAdvisorModal`) powered by NVIDIA NIM that evaluates saved PostgreSQL trade history, identifies recurring mistakes, outputs `HOLD` / `CLOSE` recommendations for active positions, and provides an account growth plan.

### 4.3 Manual Backtest Engine (`/backtesting`, `/api/backtests/btc-atm-straddle*`)
- **FR-3.1 Hybrid Tick + 1m Candle Replay:**
  - Select ATM strikes using `.DEXBTUSD` 1-minute spot index closes (`spot_at`), falling back to put-call parity median if index data is absent.
  - Execute on real trade ticks first and bridge missing buckets/silent legs (`>= 2m` lull) using strictly causal 1-minute option candles (`open` at minute boundary or closed bar `<= t`, preferring `trade` over `mark`).
  - Tag every simulated trade with data provenance (`ticks`, `hybrid`, `candles_1m`).
- **FR-3.2 Strategy & Cost Parameters:**
  - Configurable date range (with per-day archive coverage dots in `Calendar`), IST entry/exit times, scheduled expiry exit (`17:30 IST`), weekday filters, lot size, capital, Stop Loss (`%` default or `pts`), Take Profit (`%` default or `pts`), combined max USD loss cap, `fee_bps`, `slippage_points`, and 3× premium imbalance rebalancing.
- **FR-3.3 Analytics & Persistence:**
  - Output Gross & Net P&L (`USD` / `INR`), ROI %, Sharpe ratio, win rate, profit factor, max drawdown, win/loss streaks, monthly breakdown table, equity curve chart, and leg-level fill ledger.
  - Persist backtest runs to PostgreSQL (`/api/backtests/saved`) and support AI Advisor pop-up analysis.

### 4.4 Backtest Automation (`/automation`, `/api/backtests/automation*`)
- **FR-4.1 Multi-Range Parameter Sweep:**
  - Sweep combinations of entry times, exit times, stop losses, and take profits across multiple distinct date periods (`date_ranges`, with `Split yearly`, `Last 4 quarters`, and custom periods).
  - Preview total combinations before execution (`/automation/preview`).
- **FR-4.2 Ranking, Export & Handoff:**
  - Rank results by Net Return %, Net P&L, Sharpe, or Max Drawdown.
  - Support async `.csv.gz` export, seamless handoff from Manual Backtest (`Automate Across Time Ranges →`), one-click `Replay →` back to Manual Backtest, and AI Advisor pop-up review.

### 4.5 Algo Trade Engine (`/algo-trade`, `/api/algos/*`)
- **FR-5.1 Strategy Configuration:**
  - Build, edit, activate/deactivate, and delete hedged BTC ATM short straddle strategies with:
    - Execution Mode (`Paper` dry-run vs `Live` Delta execution)
    - Expiry Cycle (`Daily 0DTE`, etc.), IST Entry/Exit windows, Next-Day Exit toggle, Weekday toggles
    - Lots per leg, **Leverage (`1x–200x`)**, **Margin Mode (`Portfolio` / `Cross` / `Isolated`)**
    - Sideways BTC filter (`Max BTC Move %`), Combined Hard Stop Loss, Combined Take Profit, Breakeven SL Lock Profit, Trailing SL Activation & Offset, and Minimum Combined Premium.
- **FR-5.2 Performance Visualization & Cycle History:**
  - Display a complete portfolio/algo performance graph on the main Algo Trade page showing strategy names, plus a strategy detail pop-up with per-strategy graphs and Profit & Loss statements.
  - Persist every algo trade cycle (`algo_trade_cycles`) in PostgreSQL with starting/ending capital, capital return %, and placed orders; provide a **View** button opening a detailed cycle pop-up.
  - Provide chronological execution audit logs and an AI Advisor pop-up for strategy optimization.
- **FR-5.3 Live Execution Safety:**
  - A live algo evaluates and closes only its own open cycle's call and put legs, never other positions on the account.
  - If either entry leg fails, flatten any filled leg (including a leg Delta shows as filled after a timeout) with a reduce-only order, mark the algo `error`, email the user, and do not retry entry that day.
  - Overlapping worker ticks must never evaluate the same algo concurrently (per-algo Postgres advisory lock).

### 4.6 Portfolio & Live Delta Trading (`/portfolio*`, `/api/portfolio/*`)
- **FR-6.1 Overview (`/portfolio`):** Reconciled day-wise balance ledger combining deposits, withdrawals, synced orders, and fills, with a day-detail pop-up modal.
- **FR-6.2 Active & 1m Track (`/portfolio/active`):**
  - Display open positions with Side, Size, Entry, Mark, **Delta-accurate Unrealized P&L** (computed from realizable exit quote: `best_bid` for long, `best_ask` for short, falling back to `mark_price`), Margin (Portfolio Margin aware), Expiry countdown, and live Greeks (`Δ / Θ / ν`).
  - Render a 1-minute intraday realized + open MTM P&L curve (`Current Day Progress`), High/Low day P&L, exact Delta Stop Loss vs Take Profit orders (distinguishing `take_profit_order` via `stop_order_type`), and per-position approximate SL/TP USD targets.
  - Provide a **Place Live Order Ticket** (Market/Limit, Size, Leverage `1x–200x`, Reduce-only) and one-click position close.
- **FR-6.3 Trade History (`/portfolio/history`):** Filterable synced order/fill history with CSV export.
- **FR-6.4 Option Chain (`/portfolio/chain`):** Live Delta BTC options chain with bid/ask/mark, IV, Greeks, and quick order/straddle entry.

### 4.7 Portfolio Balance Protection & Trailing Stoploss
- **FR-7.1 Hard Combined Loss Limit:** Monitor combined unrealized P&L across all open Delta positions every **250 ms** (`protection` service, accounts checked concurrently, ≤30% of each user's Delta API quota, per-account pause on HTTP 429 until `X-RATE-LIMIT-RESET`) and on live refresh. Trigger on **net exit P&L** — realizable P&L from walking the live L2 order book for the position size, minus estimated round-trip fees: if `net_exit_pnl <= -max_loss_usd`, automatically close all open positions.
- **FR-7.2 Portfolio Trailing Stoploss & Breakeven Profit Lock:**
  - Operates purely at the portfolio monitoring level **without modifying any SL/TP orders on Delta Exchange**.
  - Parameters: `Activation Profit (USD)`, `Breakeven Lock Profit (USD)`, and `Trailing Offset from Peak (USD)`.
  - Once combined unrealized P&L reaches `Activation Profit`, persist `peak_pnl_usd` and set `locked_floor_usd = max(breakeven_profit_usd, peak_pnl_usd - trail_offset_usd, prev_floor)`.
  - As profit grows, the floor trails upward monotonically; if combined P&L drops to or below `locked_floor_usd`, automatically close all open positions and reset the cycle's `peak_pnl_usd` and `locked_floor_usd`.

### 4.7a Trading Mode & Execution Safety
- Global per-account mode: `read_only`, `close_only` (default), `live`; `disconnected` when no Delta key. Enforced in `DeltaClient._authorize` on every mutating call, fail-closed; a reduce-only close is still allowed if the mode lookup itself fails.
- Enabling `live` (`PUT /api/profile/trading-mode`) requires the user's own Delta key, a successful credential check and the typed confirmation `ENABLE LIVE TRADING`; changes are recorded in `audit_events`.
- Live algos commit the open cycle before placing orders, unwind partially filled entries, keep a cycle open if an exit only partly closes, and keep managing exits when paused.
- Backtests book stop-loss, breakeven and trailing exits at the observed premium (a gap fills through the stop), take-profit at the target.

### 4.8 NVIDIA NIM AI Advisor (`/api/ai/*`, `AiAdvisorModal`)
- **FR-8.1 Context-Aware Modal Advisor:** Clicking the **AI Advisor** button in any module opens a pop-up modal sending module-specific live/backtest context to the user's selected NVIDIA NIM model and rendering structured actionable insights, risks, and follow-up Q&A.

### 4.9 Notifications & Journaling
- **FR-9.1 Email Notifications:** One app-managed email service sends every email (OTPs, action emails on algo entry/exit/error and protection closes, scheduled AI account digests every `15 min`–`7 days`) from the fixed sender `Delta Research <info@amitkumartech.in>` to the account's own email. Provider: Brevo SMTP, with an optional Mailjet fallback. Users only choose alerts on/off and digest timing (`/api/profile/email-alerts*`); per-user SMTP is retired.
- **FR-9.2 Trading Journal (`/journal`, `/api/journal`):** CRUD journal entries with strategy/mistake tags, P&L, rationale, and lessons learned.
- **FR-9.3 Risk Center (`/risk`) & System Health (`/system-health`):** Portfolio risk summary and platform status views.

### 4.10 Gold (XAUT) Backtesting & Paper Trading (`/gold`, `/gold/backtest`, `/algo-trade?asset=gold`, `/api/gold/*`)
- **FR-10.1 Instrument & data:** Verified XAUTUSD spec from the public catalog; full available 1m history (trade, mark, funding, index) with pinned, checksummed snapshots and a per-day coverage audit; forward-only WebSocket tick recording. No fabricated or back-filled history.
- **FR-10.2 Gold Candle Backtesting (`/gold/backtest`, `/backtesting?asset=gold`, `POST /api/gold/backtest`):** Causal, deterministic candle replay over local XAUTUSD snapshots with spread, slippage, taker fees + GST, estimated funding, sizing rules, saved run library, equity chart + CSV/table export, and simulated trade log.
- **FR-10.3 Combined BTC & Gold Algo / Paper Trading (`/algo-trade`):** Unified execution workspace managing BTC Options Algos (`Paper`/`Live`) and Gold Paper Algos (`Paper Only`, disabled drafts by default, simulated fills and append-only ledger). Live Gold execution remains disabled out of scope.

---

## 5. Non-Functional Requirements

- **NFR-1 Exchange Calculation Parity:** Option unrealized P&L must match Delta Exchange India's UI (`best_bid` for long options, `best_ask` for short options, `contract_value = 0.001`), and `take_profit_order` triggers must never be mislabeled as Stop Loss orders.
- **NFR-2 Responsive UI/UX:** All pages, sub-tabs, toolbars, KPI grids, charts, and modals must render cleanly across desktop (`>= 1024px`), tablet, and mobile (`375px–430px`) viewports without horizontal page overflow (`grid-template-columns: minmax(0, 1fr)` on page/panel/stack grids, `overflow-x: clip`, wrapping toolbars).
- **NFR-3 Reliability & Concurrency:** Async SQLAlchemy with `NullPool` for PgBouncer/Supabase compatibility; separate `celery` and `realtime` queues/workers plus a dedicated `protection` process so long backtests/sweeps never block API responses, balance protection, or algo ticks; Delta API usage stays within the 20,000 units / 5 min quota with 429 back-off.
- **NFR-4 Security:** Encrypted API secrets at rest, HTTPS via Caddy TLS in production, strict CORS/session cookie handling, and operator token isolation.

---

## 6. Success Metrics

- **Data Fidelity:** `0` invalid rows in `trades.duckdb` (`64.8M+` ticks), `0` duplicate `trade_id`s in `deribit.duckdb`, and `< 1%` UPNL variance vs Delta Exchange India live UI.
- **Protection Latency:** Balance protection & trailing SL evaluated every `250ms` by the `protection` service + immediately on `/api/portfolio/active` refresh.
- **Build & Deployment Health:** Zero TypeScript/Vite build errors, passing pytest suite, and `HTTP/2 200` health on `https://algotradedelta.duckdns.org`.

## Implemented terminal interactions

The workspace groups BTC research, Gold market/backtesting, unified BTC & Gold execution, portfolio and system tools by task. Ctrl/Cmd+K searches these destinations. Settings includes table density. Replay results offer a session range, an accessible P&L table and CSV downloads. The read-only automated testing directory is at `/testing`. Implementation and verification records are in [docs/ui-ux](docs/ui-ux/PROGRESS.md).

The BTC strategy builder shares configuration with the algo editor. The live order ticket explains account permission restrictions and requires reconciliation after an indeterminate submission. Automated tests exercise the two-step Read Only change, explicit paper start and indeterminate order response against local fixtures.
