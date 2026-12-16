# Delta Research — BTC & Gold Options Backtesting, Algo Trading & Live Portfolio Platform

A full-stack research, backtesting, automated straddle execution and live portfolio risk platform for **Delta Exchange India**. It covers **BTC options**, **Gold (XAUT) options** and **Gold (XAUTUSD) perpetual futures research**. The platform combines **89.99M+ historical option trade ticks** and **33.66M+ 1-minute candles** in DuckDB with **PostgreSQL (Supabase)** persistence, always-on asyncio trading loops, a **Celery** research worker, **NVIDIA NIM** AI coaching, and live Delta trading with server-side portfolio protection.

Production: **https://algotradedelta.duckdns.org** (Oracle Cloud 1 GB VM, Caddy HTTPS).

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
         │  1 uvicorn worker       │   BACKEND_URL       │  served by Nginx)       │
         └────────────┬────────────┘                     └─────────────────────────┘
                      │
         ┌────────────┼────────────────────────┬────────────────────────┐
         ▼            ▼                        ▼                        ▼
  ┌────────────┐┌───────────┐       ┌─────────────────────┐  ┌─────────────────────┐
  │ PostgreSQL ││   Redis   │       │   Offline DuckDB    │  │ Delta Exchange India│
  │ (Supabase) ││  (broker) │       │ (ticks + 1m candles)│  │   & NVIDIA NIM API  │
  └────────────┘└─────┬─────┘       └─────────────────────┘  └─────────────────────┘
                      │
   ┌──────────────────┼──────────────────────┬──────────────────────────┐
   ▼                  ▼                      ▼                          ▼
┌──────────────┐ ┌─────────────────────┐ ┌──────────────────────┐ ┌───────────────────────┐
│ worker       │ │ realtime-worker     │ │ protection           │ │ portfolio-scheduler   │
│ Celery,      │ │ algo_loop (asyncio) │ │ protection_loop      │ │ portfolio_loop        │
│ queue celery │ │ • 1s algo engine    │ │ • every 200–250 ms   │ │ • 1m active snapshots │
│ • backtests  │ │ • margin-mode sync  │ │ • L2-book exit value │ │ • 1m digest emails    │
│ • sweeps     │ │ • heartbeat file    │ │ • 429 back-off       │ │ (micro VM only)       │
└──────────────┘ └─────────────────────┘ └──────────────────────┘ └───────────────────────┘
```

- **Trading loops are separate processes.** Research backtests can't starve algo exits or portfolio protection.
- **One shared HTTP keep-alive client per process.**
- **Single-flight option-chain downloads:** concurrent algos share one Delta request per asset instead of each fetching the chain.
- **Health checks:** each loop writes a heartbeat file that its Docker health check reads.

---

## Workspace Modules

The top navigation groups pages as **Terminal · Backtest · Algos · Portfolio · Risk · System**. **Ctrl/Cmd + K** opens a search over every destination. A header bell shows notifications. The header also carries the **Trading mode** control and an **Emergency Stop** button on every page.

### 1. Terminal / Dashboard (`/`, `/dashboard`)
- **Account and trading snapshot:** live Delta wallet balance, available margin, open-position P&L, saved trade-history win rate and net P&L, and Algo Engine status.
- **Market ticker** (`GET /api/dashboard/ticker`): BTC and Gold spot, shown in the footer.
- **AI account coach** (NVIDIA NIM): reviews saved trade history and open positions (HOLD / CLOSE), and points out mistakes and growth ideas.
- **Balance masking:** the eye toggle hides balances everywhere.

### 2. Backtesting (`/backtesting`)
One page with three asset tabs:

| Tab | URL | Engine |
|---|---|---|
| **BTC Options** | `/backtesting` | Hybrid tick + 1m-candle ATM straddle simulator (`backend/app/backtesting/btc_straddle.py`, `services/option_ticks.py`) |
| **Gold Options** | `/backtesting?asset=gold-options` (also `/gold`, `/gold/backtest`) | XAUT option straddle backtest (`POST /api/gold/options/straddle-backtest`) on the same engine |
| **Gold Futures** | `/backtesting?asset=gold` | XAUTUSD perpetual candle backtester (`backend/app/gold/engine.py`, `POST /api/gold/backtest`) |

- **BTC options data:**
  - attaches `delta_candles_1m.duckdb` read-only, alongside `trades.duckdb` and `deribit.duckdb`;
  - picks the ATM strike from `.DEXBTUSD` 1-minute index closes, falling back to the put-call-parity median;
  - fills tick gaps (pre-archive expiries, missing buckets, legs with no trade for ≥ 2 minutes) with strictly causal 1-minute option candles;
  - tags each trade `ticks`, `hybrid` or `candles_1m`.
- **Strategy controls:**
  - Stop Loss and Take Profit in **% of entry premium** (default), **points** or **USD**;
  - a combined USD exit cap;
  - scheduled exits (17:30 IST expiry for BTC, 21:30 IST for Gold);
  - weekday filters;
  - `fee_bps` + `slippage_points`;
  - 3× premium-imbalance rebalancing.
- **Defaults:** new backtests start with USD 1,000, or the equivalent in the display currency. Sizes start at 100 BTC lots or 1,000 Gold lots per leg.
- **Saved runs:** shared per owner, reopen with full daily trade detail, deletable one at a time, and reviewable by the AI Advisor.
- **Run size limit:** results larger than **25 MB** are not saved, and opening one returns **HTTP 413** instead of exhausting server memory (`MAX_OPEN_RESULT_BYTES`).
- **Gold Futures:**
  - risk sizing; stops, targets, trailing and breakeven;
  - spread, slippage and funding modelling;
  - equity curve with CSV/table export, a simulated trade log, and one-click paper-draft creation.

### 3. Algo Trading (`/algo-trade`, `?asset=btc|gold`)
A unified execution workspace for **BTC options** and **Gold (XAUT) options** ATM short-straddle algos, in **Paper** (dry run, default) or **Live** (real Delta orders) mode. Asset tabs are **All assets · BTC options · Gold options**. The legacy `/gold/paper` redirects to `?asset=gold`.

**Strategy settings** (Create / Edit dialog):
- **Asset, identity and schedule:**
  - underlying, name, execution mode;
  - expiry cycle (Daily 0DTE / Next day / Weekly);
  - IST entry and exit times, with optional next-day exit;
  - active weekdays.
- **Sizing, leverage and entry filters:**
  - lots per leg;
  - **leverage is automatic:** each entry uses the highest leverage Delta allows for that contract;
  - **Margin mode** (Portfolio / Cross / Isolated; see below);
  - sideways filter (max spot move % over 2 h);
  - minimum combined premium.
- **Exits:**
  - combined hard stop loss and take profit (`% Entry`, `Points`, `USD`);
  - portfolio breakeven lock;
  - trailing SL activation and offset, with optional *disable TP once trailing*.

**Saved algos list:**
- newest created or edited strategy first (`edited_at`; engine runs don't reorder it);
- a filter box on the left;
- each row has a Paper/Live switch, Active/Paused toggle, next-run countdown, net P&L, and view / pause / evaluate / edit / duplicate / delete actions.

**Performance and history:**
- **Persisted cycles** (`algo_trade_cycles`): entry and exit premium, legs, fees, net P&L, starting and ending capital, and the order log.
- **SL/TP recorded at entry:** the stop loss and take profit in force when each cycle opened are saved in `exit_thresholds`.
  - Older cycles show values estimated from the strategy's current settings, marked **≈**.
- **Algo detail pop-up:** parameters, P&L statement, equity graph, a trade-cycles table and logs.
- **Cycle View pop-up:** 3-minute price timeline, chart, and orders.
- **Pop-ups never scroll sideways:** tables wrap on desktop and turn into labelled cards on mobile.
- **Saved algo trade history:** the status pill's tooltip shows the exit reason (e.g. *TP hit*, *Trailing SL hit*).
- **Algo execution logs:** collapsed by default.
- **Strategy IDs:** every strategy has a backend-only UUID (`strategy_uid`). It is never sent to the browser; the API keeps using numeric `id`.

**Live execution safety:**
- **Own legs only:** a live algo manages only its own cycle's call and put legs. Manual or other positions on the account never drive its SL/TP/trailing decisions and are never closed by it. Account-wide protection is §5.
- **Entry window:** entry time to +5 min IST, once per day. A per-algo Postgres advisory lock stops overlapping ticks from entering twice.
- **Commit first:** the entry intent is committed before any order is sent.
- **Price band and book depth:** both legs are sold with an IOC limit no worse than mark − `ENTRY_PRICE_BAND_PCT` (default 5%). Nothing is sent unless both order books show enough bids inside the band.
- **Failed leg:** if one leg fails, whatever filled is flattened with a reduce-only market order, the algo is marked `error`, and an *Entry Failed* email is sent.
- **Order tags:** orders carry `client_order_id` tags (`dr<cycle>-e|u|x-<product>`).
- **Reconciliation:** a live cycle whose legs have been gone from Delta for more than 2 minutes is closed as `reconciled`.

**Balance check (live algos only):**
- **2 minutes before entry:** the engine picks the straddle it would trade and estimates the margin needed: per leg, lots × contract value × spot ÷ leverage (the same figure as Delta's order screen), plus entry fees. It compares this with the wallet's available balance. If the balance is short, it logs it, emails the user once and does nothing else on the account (no margin-mode switch).
- **At entry time:** the estimate is repeated. If the balance covers it, the trade is placed (one attempt); if not, or if the balance can't be read, the entry is skipped for the day (`skipped_insufficient_margin`, no order placed).

**Margin-mode sync (live algos only):**
- **Account-wide setting:** Delta applies the margin mode to the whole account. The engine **tries** to switch the account to the strategy's mode; the switch never blocks or changes a trade.
- **Pre-entry check, 1–2 minutes before entry:** the switch is attempted and the result is logged (*Pre-entry check: account confirmed in … margin mode* or *could not switch …; entry will still go ahead*).
- **At entry:**
  - the switch is attempted again just before orders are sent; if it fails, the algo logs it and enters anyway in the account's current mode;
  - a confirmation is cached for 5 minutes per account.
- **In emails:** every algo email (entry, breakeven/trailing lock, exits, errors) has a **Margin Mode** line, e.g. *Cross (confirmed on Delta)*, *Cross requested; switch failed (…)*, or *Isolated (paper: account mode not changed)*.
- **How it calls Delta:**
  - reads the account (`GET /v2/profile`, falling back to `GET /v2/sub_accounts`);
  - skips the change when Delta already reports the target mode;
  - otherwise sends `PUT /v2/users/margin_mode` with `{"margin_mode", "subaccount_user_id"}`;
  - if Delta refuses but every open position already reports the target mode, it counts as confirmed.
- **Gold options must not use Portfolio margin.** Delta doesn't allow it for Gold, so:
  - Gold algos default to **Cross**;
  - Portfolio isn't offered for Gold in the form, and the API rejects it;
  - migration `029` moved existing Gold algos from Portfolio to Cross.
- **Paper algos never change the account's margin mode.**

### 4. Portfolio & Live Delta Trading (`/portfolio`)
- **Overview** (`/portfolio`): a reconciled day-by-day balance ledger built from deposits and withdrawals, synced orders and recent fills. Click any day for its trades.
- **Active & 1m track** (`/portfolio/active`):
  - **Open positions:**
    - realizable unrealized P&L (best bid for long options, best ask for short options, else mark);
    - entry and mark prices, margin, expiry countdown;
    - Greeks (Δ / Θ / ν).
  - **Intraday:**
    - minute-by-minute realized + open MTM P&L chart, with day high and low;
    - detection of Delta stop-loss / take-profit orders;
    - a **live order ticket** (market or limit, leverage, reduce-only).
- **Trade history** (`/portfolio/history`): filterable, exportable fills and orders.
- **Option chain:** a live BTC/Gold chain (strikes, bids/asks, marks, IV, Greeks) opened from the Algo page, with order and straddle prefill.
- **Snapshot index:** active snapshots are looked up via the `active_trade_snapshots(owner_key, sampled_at)` index (migration `026`).

### 5. Portfolio Balance Protection & Trailing Stop Loss
Configured in **Settings → Balance protection** and run by the always-on `protection` service.
- **Max combined loss limit:**
  - closes every active Delta position when the combined loss reaches your limit;
  - the loss is judged on **net exit P&L**: walking the live L2 order book for your size, minus estimated round-trip fees, rather than the top-of-book quote;
  - checked every `PROTECTION_INTERVAL_MS` (200 ms in Docker, 250 ms in `.env.example`, minimum 150 ms).
- **Delta rate limits:**
  - polling is capped at 30% or less of Delta's per-user quota (20,000 units per 5 min);
  - an account pauses on HTTP 429 until `X-RATE-LIMIT-RESET`.
- **Portfolio trailing SL and breakeven lock:**
  - trail the whole portfolio's combined P&L **without modifying any SL/TP orders on Delta**;
  - once P&L reaches the activation profit, the floor is `max(breakeven_profit, peak − trail_offset)`, and all positions close if P&L pulls back to it;
  - the peak and floor reset when the set of open positions changes;
  - only live algo cycles it owns are closed.

### 5a. Trading Mode (global live-trading switch)
Shown in the header on every page. It is enforced server-side in `DeltaClient` on **every** order, cancel, edit, leverage and **margin-mode** call. The mode is re-read from the database each time, and anything unrecognised is refused.
- **Read only:** no exchange changes of any kind; protection does not act.
- **Close only** (default for every account):
  - only reduce-only orders and cancels of non-protective orders;
  - balance protection, algo exits and manual closes still work;
  - algos don't open new cycles (`blocked_trading_disabled`);
  - margin mode can't be changed.
- **Live:**
  - everything is allowed;
  - turning it on requires your own Delta key, a successful credential check and typing `ENABLE LIVE TRADING`.
  - Every change is written to `audit_events`.
- **Disconnected:** no Delta key is saved.
- The headless operator's mode comes from `OPERATOR_TRADING_MODE` (default `close_only`).

### 5b. Emergency Stop
The header **Stop** button has two options:
- **Pause algos and cancel entry orders:** stop-loss and reduce-only orders are never cancelled.
- **Also close every open position:** you must type `CLOSE ALL`.

An algo tick that is mid-entry finishes before the pause takes effect. Failures are listed in the dialog and in an email, and an `emergency_stop` audit event is written (`POST /api/algos/emergency-stop`, `{"flatten": true}` to close positions).

### 6. Settings, Authentication & Encrypted Credentials (`/profile`)
Sections: **Trading defaults · Appearance · Delta Exchange API · Balance protection · AI configuration · Email delivery · Security and operator**, plus a **Connections** card with the live status of each integration.
- **Sign-in:** email/password with OTP verification, Google OAuth or Supabase Auth (incl. PKCE) linking, and the workspace operator token.
- **Trading defaults** (pre-fill new backtests and algos): timezone, display currency, lot size, capital, leverage, margin mode, expiry mode, fee bps, entry and exit times, SL/TP.
- **Delta Exchange API:** the Delta India key and secret are verified on save and stored encrypted per user (Fernet).
- **Margin mode panel:**
  - shows the mode Delta reports for the account (*On Delta · Portfolio Margin*);
  - switches the whole account to Portfolio, Cross or Isolated after a confirmation dialog;
  - requires Live trading mode and is audited (`margin_mode_changed`);
  - live algos still switch the account to their own mode before each entry.
- **AI configuration:** NVIDIA NIM API key and model selection, stored encrypted.
- **Appearance:** light / dark / system theme and table density.

### 7. Email Notifications & Digests
- **One email service for the whole app** (`backend/app/services/mailer.py`). Every email, including sign-up and password-reset OTPs, alerts and digests, is sent as **`Delta Research <info@amitkumartech.in>`**, with Reply-To set to the same address (replies reach the OpenInbox admin inbox). The sender is fixed in code; no request, profile or worker can change it.
  - **Transport:** server-side SMTP from env. Primary is Brevo (`smtp-relay.brevo.com:587`, STARTTLS). An optional fallback (Mailjet, `SMTP_FALLBACK_*`) is used only when the primary cannot be reached or rejects the login, never after the message data was sent, so nothing is delivered twice.
  - **Recipient:** each account's own sign-in email. Users have no SMTP settings to enter; per-user SMTP was retired (migration `030`), and the old `/api/profile/smtp*` routes return `410 Gone`.
  - **Preferences** (Settings → Email delivery): alerts on/off (on by default), scheduled digest on/off, interval and time (`PUT /api/profile/email-alerts`). Test and digest-now buttons send at most one email a minute per account.
  - **Free-tier budget:** Brevo Free allows 300 emails a day. A 15-minute digest is 96 a day per user, so keep frequent digests rare and leave room for OTPs.
  - Supabase Auth is used only for Google sign-in and sends no app email.
- **Action emails:**
  - algo entry and exit (SL, TP, trailing SL, scheduled exit);
  - entry failures and exchange errors;
  - reconciliations, balance-protection closes and emergency stops;
  - include NVIDIA NIM analysis when configured.
- **Scheduled AI account digests:** every 15 min to 7 days, or daily at a chosen IST time, or on demand (`POST /api/profile/email-alerts/digest-now`).

### 8. Risk & System Health
- **Portfolio Risk Center** (`/risk`): exposure and risk summary built from the live overview and active positions.
- **System Health** (`/system-health`): execution mode, Delta connectivity, archive status, loop and worker status, and protection status.

### 9. Gold Data (XAUTUSD)
- **Data:**
  - full public 1-minute history (trade, mark, funding, index) since listing on 2026-04-17, via `python -m scripts.gold_data sync|snapshot|audit` (resumable, checksummed Parquet snapshots, per-day coverage audit);
  - Delta publishes no historical ticks, so `python -m scripts.gold_recorder` (the `gold-recorder` service) records public WebSocket ticks from now on.
- **Live trading scope:** Gold **options** straddles trade live or on paper through the Algo page (§3). The Gold **futures** backtester is research-only and has no live order path.
- **Disable:** set `GOLD_ENABLED=false` to turn off `/api/gold/*`.

---

## Offline BTC Options Archives (`options-data/`)

- **`trades.duckdb`:** Delta Exchange India BTC option trade ticks. 64,818,827 ticks across 86,319 contracts, 2024-04-01 to 2026-11-28, 0 invalid rows, with materialized `archive_buckets`.
- **`delta_candles_1m.duckdb`:**
  - `.DEXBTUSD` 1-minute spot index: 1,549,379 bars, 2023-12-18 to 2026-11-28;
  - 1-minute option trade OHLCV: 13,728,307 bars;
  - mark candles: 18,386,406 bars;
  - all option bars together: 32,114,713 across 13,431 symbols.
- **`deribit.duckdb`:** Deribit inverse BTC option ticks. 25,172,584 unique ticks across 96,849 contracts, 2016-11-29 to 2026-11-28.
- **Combined:** 89,991,411 option trade ticks and 33,664,092 1-minute bars, audited in `options-data/completeness_report.json`.

---

## Database Migrations (`backend/alembic/versions`)

Alembic migrations run automatically through the `migrate` container on every deploy. Notable recent ones:

| Rev | What it does |
|---|---|
| `020` | Trading modes (`read_only` / `close_only` / `live`) + `audit_events` |
| `021`–`024` | Trading defaults, digest time, *disable TP on trailing*, protection max-loss unit |
| `025` | Backtest timelines |
| `026` | Index `active_trade_snapshots(owner_key, sampled_at)` |
| `027` | `algo_trade_cycles.exit_thresholds` (SL/TP recorded at entry) |
| `028` | `algo_strategies.strategy_uid` (backend-only UUID, unique, backfilled) |
| `029` | `algo_strategies.edited_at` (newest-first ordering, backfilled from `created_at`); moves Gold algos from Portfolio to Cross margin (not reverted on downgrade) |
| `030` | Central email service: `users.smtp_enabled` now means "email alerts on" and defaults to true; accounts that never set up SMTP are switched on |
| `031` | Drops the retired per-user SMTP columns (`smtp_host`, `smtp_port`, `smtp_user`, `smtp_password_encrypted`, `smtp_from`, `smtp_to`, `smtp_use_tls`); downgrade re-creates them empty |

> **Caution:** a local `.env` may point `DATABASE_URL` at the shared production database. Test migrations against a throwaway Postgres (e.g. `docker run postgres:17-alpine`) rather than running `alembic upgrade` locally.

---

## Project Structure

```
├── backend/
│   ├── alembic/versions/         # Migrations 001–029
│   ├── app/
│   │   ├── backtesting/          # Hybrid straddle simulator, sweeps, reports
│   │   ├── core/                 # Config, security, encryption, logging
│   │   ├── db/                   # Async SQLAlchemy engine/sessions, advisory locks
│   │   ├── gold/                 # XAUTUSD futures candle engine
│   │   ├── integrations/         # Delta Exchange India REST/HMAC client (single-flight chain cache), NVIDIA NIM
│   │   ├── models/               # User, Backtest, Portfolio, AlgoStrategy, AlgoTradeCycle, AuditEvent
│   │   ├── repositories/         # Persistence (incl. saved-run size guard)
│   │   ├── routes/               # ai, algo, auth, backtest, dashboard, gold, portfolio, profile, settings
│   │   ├── schemas/              # Pydantic request/response models
│   │   ├── services/             # Algo engine, protection, portfolio reconciliation, trading permissions, emails, AI
│   │   ├── strategies/           # BTC ATM straddle rules and cost helpers
│   │   └── workers/              # algo_loop, protection_loop, portfolio_loop, Celery worker + tasks
│   ├── scripts/                  # gold_data, gold_recorder, straddle/sweep CLIs, archive builders, seed_local_demo
│   └── tests/                    # Pytest unit & integration tests
├── frontend/
│   └── src/
│       ├── api/                  # Typed Axios clients
│       ├── components/           # forms/, modals/, ui/ (ConfirmDialog, CommandPalette, EmergencyStopControl, TradingModeControl…)
│       ├── design/               # Glass design system (Glass.tsx, glass.css, TopNav, Notifications, statusReasons, pages/*.css)
│       ├── pages/                # Dashboard, Backtesting, AlgoTrade, Portfolio, PortfolioRisk, Profile, SystemHealth, Auth
│       ├── App.tsx, navigation.ts
│       └── style.css
├── deploy/oci/                   # VM bootstrap, Caddyfile, micro/prod compose, deploy.sh, MICRO.md, maintenance page
├── scripts/                      # setup.sh, migrate.sh, archive import/audit tools, test_delta_api.py
├── automation-testing/           # UI, API, performance and backtest-matrix test framework
├── docker-compose.yml
└── docker-compose.prod.yml
```

---

## API Reference

Protected endpoints accept session cookies, user bearer tokens, or `Authorization: Bearer <API_TOKEN>`. Interactive docs are served at `/docs`.

- **Health:** `GET /health`, `GET /api/health`
- **Auth** (`/api/auth`):
  - `GET /session`, `GET /providers`
  - `POST /signup`, `/verify-email`, `/resend-otp`, `/login`, `/logout`, `/forgot-password`, `/reset-password`
  - `GET /google/url`, `POST /google/callback`, `/supabase/callback`, `/supabase/pkce`
- **Profile and keys** (`/api/profile`):
  - `GET|PUT ""`: profile, trading defaults, protection and trailing settings
  - `PUT /password`, `PUT /trading-mode`
  - `PUT|DELETE /delta-key`, `/operator-token`, `/nvidia-nim`
  - **`GET /margin-mode`** (read-only: the mode Delta reports) and **`PUT /margin-mode`** (`{"margin_mode": "portfolio"|"cross"|"isolated"}`; Live mode only; audited)
  - `POST|DELETE /google/link`, `POST /supabase/link`, `POST /supabase/pkce-link`
  - `PUT /email-alerts`, `POST /email-alerts/test`, `POST /email-alerts/digest-now` (the retired `/smtp*` routes return 410)
- **Operator Delta settings:** `GET|PUT|DELETE /api/settings/delta` (operator token only)
- **Dashboard** (`/api/dashboard`): `GET /ticker`, `GET /summary`, `POST /ai-insights`
- **BTC backtests** (`/api/backtests`):
  - `GET /completeness`
  - `GET /btc-atm-straddle/dates`; `POST /btc-atm-straddle`, `/btc-atm-straddle/entry-reference`, `/btc-atm-straddle/day-timeline`, `/btc-atm-straddle/summary`, `/btc-atm-straddle/sweep`
  - `GET /saved`, `GET|DELETE /saved/{backtest_id}` (413 when a run exceeds 25 MB)
  - `GET /jobs/{job_id}`, `GET /jobs/{job_id}/sweep-export`
- **Gold** (`/api/gold`):
  - `GET /templates`, `GET /backtest/dates`, `POST /backtest`, `GET /backtests`, `GET|DELETE /backtests/{backtest_id}`
  - `GET /options/straddle-dates`, `GET /options/chain`, `POST /options/straddle-backtest`, `GET /options/{backtest_id}/timeline/{day}`
- **Algos** (`/api/algos`):
  - `GET ""`, `POST ""`, `PUT /{algo_id}`, `PATCH /{algo_id}/mode`, `POST /{algo_id}/toggle`, `POST /{algo_id}/evaluate`, `DELETE /{algo_id}`
  - `GET /cycles/{cycle_id}/timeline`, `GET /options-preview`
  - `POST /emergency-stop`
- **Portfolio** (`/api/portfolio`):
  - `GET /overview`, `GET /day/{day}`, `GET /active`, `POST /active/send-ai-email`, `GET /intraday`, `POST /track-now`, `GET /history`
  - `POST /orders`, `PUT|DELETE /orders/{order_id}`, `POST /positions/close`, `POST /straddle`
- **AI Advisor** (`/api/ai`): `GET /models`, `POST /advise`

---

## Configuration

Copy `.env.example` to `.env`. Never commit it. Key variables:

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `DIRECT_URL`, `POSTGRES_PASSWORD` | Postgres / Supabase connection |
| `API_TOKEN`, `AUTH_SECRET` | Operator token and session signing |
| `DELTA_API_KEY`, `DELTA_API_SECRET` | Operator (headless) Delta key; users store their own keys encrypted in Settings |
| `OPERATOR_TRADING_MODE` | `read_only` / `close_only` (default) / `live` for the headless operator |
| `PROTECTION_INTERVAL_MS` | Balance-protection poll interval (min 150) |
| `ENTRY_PRICE_BAND_PCT` | Max distance below mark for algo entry limits (default 5) |
| `GOLD_ENABLED` | Enable `/api/gold/*` (default true) |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | Supabase Auth |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Google sign-in |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_USE_TLS` | App email service, primary provider (Brevo). Empty host: OTPs are shown on screen in local development and no alerts are sent |
| `SMTP_FALLBACK_HOST`, `SMTP_FALLBACK_PORT`, `SMTP_FALLBACK_USER`, `SMTP_FALLBACK_PASSWORD` | Optional fallback provider (Mailjet) |
| `BACKTEST_DATA_SOURCE` | `auto` (default) archive selection |

---

## Running Locally

### Option 1: Docker Compose (recommended)
```bash
./scripts/setup.sh                                   # bootstrap .env and start services
# or
docker compose up -d --build --remove-orphans
```
- Web UI: http://localhost:8080. API docs: http://localhost:8080/docs.
- Sign in with email or Google, or use `API_TOKEN` from `.env` for operator mode.
- Services: `postgres`, `redis`, `migrate`, `backend`, `worker` (Celery research + Beat for the 1-minute snapshots and digests), `realtime-worker` (`algo_loop`), `protection` (`protection_loop`), `gold-recorder`, `frontend`. On the micro VM, `portfolio-scheduler` runs the minute jobs instead of Beat.
- Migrations run in the `migrate` container. You can also run `./scripts/migrate.sh`.

### Option 2: Without Docker
- **Backend:**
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
- **Trading loops and worker:** without these, algos and protection never run.
  ```bash
  cd backend
  python -m app.workers.algo_loop          # 1s algo engine + margin-mode sync
  python -m app.workers.protection_loop    # balance protection (200–250 ms)
  python -m app.workers.portfolio_loop     # 1m snapshots + digests (or run Celery with -B)
  celery -A app.workers.worker:worker worker -Q celery --concurrency=2   # backtests & sweeps
  ```
- **Frontend:**
  ```bash
  cd frontend
  npm install
  npm run dev        # http://localhost:5173, proxies /api to BACKEND_URL (default http://127.0.0.1:8000)
  npm test && npx tsc --noEmit -p . && npx vite build
  ```

---

## Production Deployment (Oracle Cloud Infrastructure)

Everything lives under `deploy/oci/`:
- **`bootstrap-vm.sh`:** installs Docker, swap and firewall rules on an Ubuntu VM.
- **`Caddyfile`:** automatic HTTPS for `algotradedelta.duckdns.org`. The `maintenance/` page is shown while containers restart.
- **`docker-compose.micro.yml`:** the 1 GB VM layout.
  - Memory and CPU limits are set per service.
  - Research runs in one Celery worker (`--pool=solo`).
  - `portfolio-scheduler` replaces embedded Beat.
  - `realtime-worker` runs `algo_loop`, alongside `protection` and Caddy.
- **`deploy.sh`:** builds the frontend locally, ships it with the shared backend image, runs migrations, and recreates the containers.
  ```bash
  OCI_HOST=ubuntu@<vm-ip> SSH_KEY=~/.ssh/<key> COMPOSE_FILE=deploy/oci/docker-compose.micro.yml bash deploy/oci/deploy.sh
  ```
  `COMPOSE_FILE=deploy/oci/docker-compose.prod.yml` is the alternative layout without Caddy.
- **After deploying:** containers take about 2 minutes to become healthy, with the maintenance page shown meanwhile. On the micro box, re-check `https://<host>/api/health` about 5 minutes after a deploy. If it returns 503 because the backend stalled under CPU starvation, restart only the backend container.
- **[deploy/oci/MICRO.md](deploy/oci/MICRO.md):** measurements, service layout, limits, and rollback.

---

## Testing

- **Backend:**
  - `cd backend && pytest && ruff check app tests alembic`;
  - unit tests cover the algo engine, margin-mode sync, live exits, protection, Gold options, the single-flight option chain, strategy UIDs and more;
  - exchange calls use fake clients; tests never place real orders.
- **Frontend:** `cd frontend && npm test && npx tsc --noEmit -p . && npx vite build`.
- **`automation-testing/`:** a separate framework for UI (Playwright + TypeScript + Axe-core), API (Pytest + HTTPX + Hypothesis), performance (Locust) and a **4,032-case backtesting matrix** (24 × 24 × 7).
  ```bash
  cd automation-testing
  make test-setup          # install UI & API test dependencies
  make test-smoke          # fast API + UI smoke suite
  make test-api            # full API regression (excludes exhaustive matrix)
  make test-ui             # full Playwright UI suite
  make test-financial      # independent financial oracle parity & invariants
  make backtest-generate   # generate 4,032-case matrix catalog (CSV/JSON/HTML)
  make backtest-preview    # preview 1,932 valid + 2,100 negative matrix counts
  make backtest-day DAY=Monday
  make backtest-exhaustive CONFIRM=1 WORKERS=2
  ```
- **CI:** GitHub Actions runs `backend-and-api` and `frontend-and-ui-typecheck` on every pull request, plus GitGuardian secret scanning.

---

## Safety Notes

- **New accounts can't trade:** every account starts in **Close only**. Live algos open nothing until live trading is enabled on purpose.
- **New strategies are dry runs:** they default to **Paper** and are saved inactive.
- **Account-wide settings are explicit:** margin-mode changes and live trading are gated by the trading mode and recorded in `audit_events`.
- **Protection keeps running:** balance protection and the algo engine run server-side, even with the browser closed.
