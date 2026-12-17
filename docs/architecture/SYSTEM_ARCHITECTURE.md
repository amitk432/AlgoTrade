# System Architecture — Delta Research

## 1. Runtime & Process Isolation
Delta Research isolates latency-sensitive trading loops from heavy CPU/DuckDB research work so long historical replays never delay risk checks or exchange exits:

| Service / Process | Entrypoint | Queue / Cadence | Purpose |
|---|---|---|---|
| `backend` | `uvicorn app.main:app` | HTTP ASGI | FastAPI REST API (`86` OpenAPI operations across `9` routers + `/health`, `/api/health`) |
| `frontend` | Nginx serving Vite `dist/` | Static + `/api` reverse proxy | Re-resolves `backend` via Docker DNS `127.0.0.11`; rate-limits auth endpoints |
| `realtime-worker` | `python -m app.workers.algo_loop` | `1s` asyncio loop | Executes active BTC & Gold options straddles, pre-entry margin checks, margin-mode sync, and writes `/tmp/algo-loop-heartbeat` |
| `protection` | `python -m app.workers.protection_loop` | `200 ms` default (`PROTECTION_INTERVAL_MS`, min `150 ms`) | Monitors portfolio net exit P&L from live L2 order book depth + fees across accounts within ≤30% Delta quota; writes `/tmp/protection-heartbeat` |
| `worker` | `celery -A app.workers.worker:worker` | `celery` queue | Runs async BTC/Gold backtests, multi-day sweeps, and `.csv.gz` / JSON exports (embedded Beat in standard Compose; `--pool=solo` on 1 GB micro VM) |
| `portfolio-scheduler` | `python -m app.workers.portfolio_loop` | `60s` (`micro` Compose) | Captures 1-minute portfolio snapshots (`_track_all_accounts`) and dispatches scheduled account digest emails (`digests`) |
| `gold-recorder` | `python -m scripts.gold_recorder --symbol XAUTUSD` | Opt-in `gold` Compose profile | Streams public Delta WebSocket `XAUTUSD` ticks (`all_trades`, `l1_orderbook`, `mark_price`, `funding_rate`, `v2/ticker`) to append-only JSONL |
| `postgres` / `redis` | `postgres:17-alpine`, `redis:7-alpine` | Stateful / Broker | Durable state (or Supabase PostgreSQL with `NullPool` / `statement_cache_size=0`) + Celery queue/results |

## 2. Backend Layering (`backend/app/`)
- **`routes/` (`9` routers):** `ai_route.py`, `algo_route.py`, `auth_route.py`, `backtest_route.py`, `dashboard_route.py`, `gold_route.py`, `portfolio_route.py`, `profile_route.py`, `settings_route.py`.
- **`schemas/` (`6` modules):** Pydantic v2 request/response contracts (`ai_schemas`, `algo_schemas`, `auth_schemas`, `backtest_schemas`, `portfolio_schemas`, `profile_schemas`).
- **`services/` (`22` modules):**
  - Execution & risk: `algo_engine.py`, `portfolio_services.py`, `trading_permissions.py`, `finance_math.py`.
  - Research & archives: `backtest_services.py`, `backtest_exports.py`, `backtest_timelines.py`, `option_ticks.py`, `tick_import.py`, `tick_preflight.py`, `tick_refresh.py`, `gold_options_runs.py`, `gold_perpetual_runs.py`.
  - Auth, AI & email: `auth_service.py`, `delta_credentials.py`, `nvidia_nim.py`, `mailer.py`, `email_notifications.py`, `email_charts.py`, `email_theme.py`, `dashboard_service.py`, `user_services.py`.
- **`backtesting/` (`4` modules):** `btc_straddle.py`, `gold_options_straddle.py`, `portfolio.py`, `reports.py`.
- **`gold/` (`7` modules):** `bars.py`, `data.py`, `engine.py`, `indicators.py`, `instruments.py`, `metrics.py`, `quality.py`, `strategy.py`.
- **`strategies/`:** `btc_atm_straddle.py` (shared rule validator, option cost points, ATM strike & SL/TP exit logic).
- **`integrations/delta_exchange/`:** `authentication.py` (HMAC-SHA256 signing & credential verification), `client.py` (shared keep-alive `httpx` pool, single-flight option-chain cache, L2 depth fetch cache, `DeltaClient._authorize` fail-closed trading mode gate, 429 rate-limit backoff).
- **`repositories/` (`3` modules):** `backtest_repository.py` (owner + shared lookup, `25 MB` open/save `RunTooLarge` guard, creator `run_by` attribution), `strategy_repository.py`, `user_repository.py`.
- **`models/` (`5` modules, `14` ORM tables):**
  - `user_models.py`: `users`, `user_sessions`, `email_otps`, `audit_events`
  - `algo_models.py`: `algo_strategies` (with backend-only `strategy_uid` and `edited_at`), `algo_execution_logs`, `algo_trade_cycles` (with `exit_thresholds`)
  - `backtest_models.py`: `backtests`, `backtest_timelines`
  - `portfolio_models.py`: `portfolio_daily_snapshots`, `active_trade_snapshots` (indexed `(owner_key, sampled_at)`), `live_option_candles_1m`, `delta_trade_records`
  - `strategy_models.py`: `strategys`

## 3. Frontend Layering (`frontend/src/`)
- **`pages/` (`9` pages):** `DashboardPage.tsx`, `Backtesting.tsx`, `AlgoTradePage.tsx`, `PortfolioPage.tsx`, `PortfolioRiskPage.tsx`, `ProfilePage.tsx`, `SystemHealthPage.tsx`, `AuthPage.tsx`, `GoldPage.tsx` (redirect).
- **`components/`:**
  - `backtesting/`: `StraddleBacktest.tsx`, `GoldOptionsBacktest.tsx`, `GoldBacktest.tsx`, `RunAnalytics.tsx`, `StraddleStopsPanel.tsx`, `StraddleTradeLog.tsx`, `TradeProcessModal.tsx`, `OptionsFeedKpis.tsx`, `BacktestCurrency.ts`, `goldStraddleAdapter.ts`, `scheduledExitTotals.ts`, `straddleAsset.ts`
  - `forms/`: `EmailAlertsForm.tsx`, `MarginField.tsx`, `NvidiaNimConfig.tsx`, `PremiumField.tsx`, `premiumThresholds.ts`
  - `modals/`: `AiAdvisorModal.tsx`, `ProfileModals.tsx`, `profileConfirmPresets.ts`
  - `ui/`: `BalanceVisibility.tsx`, `Calendar.tsx`, `CommandPalette.tsx`, `ConfirmDialog.tsx`, `CustomSelect.tsx`, `EmergencyStopControl.tsx`, `Icon.tsx`, `MarketTicker.tsx`, `ModalBackdrop.tsx`, `TableControls.tsx`, `ThemeSwitch.tsx`, `TimePicker.tsx`, `TradingModeControl.tsx`, `Workspace.tsx`, `WorkspaceViews.tsx`
  - `visuals/`: `OptionChainScene.tsx`
- **`design/` & `motion/`:** `Glass.tsx`, `glass.css`, `TopNav.tsx`, `Logo.tsx`, `Notifications.tsx`, `statusReasons.ts`, `pages/*.css`, `MotionLayer.tsx`, `countText.ts`.
- **`api/`, `utils/`, `types/`:** Typed Axios clients (`9` files), shared utilities (`chartTheme.ts`, `csv.ts`, `date.ts`, `finance.ts`), and `trading.ts`.

## 4. Database Migrations (`backend/alembic/versions/`)
Linear revision chain `001` through **`031`** (`031_drop_user_smtp_columns.py` is single source head). Highlights since `020`:
- `020`: Per-account `trading_mode` (`read_only` / `close_only` / `live`) and `audit_events`
- `021`–`024`: User trading defaults, daily digest time, `disable_tp_on_trailing`, protection max-loss unit (`usd`/`percent`)
- `025`: `backtest_timelines` daily gzipped replay storage
- `026`: Composite index on `active_trade_snapshots(owner_key, sampled_at)`
- `027`–`029`: `algo_trade_cycles.exit_thresholds`, `algo_strategies.strategy_uid` (UUID4), `algo_strategies.edited_at`, Gold algos migrated from `portfolio` to `cross` margin
- `030`–`031`: Central email alerts switch (`smtp_enabled` -> alerts opt-in) and removal of retired per-user SMTP credential columns

## 5. Central Email & Security Architecture
- **Central Mailer (`app/services/mailer.py`):** Every transactional email (OTPs, algo entry/exit/error, protection liquidation, emergency stop, scheduled/on-demand AI digest) sends from `Delta Research <info@amitkumartech.in>` using primary Brevo SMTP and optional Mailjet fallback only on pre-data connection/handshake errors. Retired `/api/profile/smtp*` routes return `410 Gone`.
- **Fail-Closed Execution Safety (`app/services/trading_permissions.py`):** `DeltaClient._authorize` inspects DB-backed `trading_mode` on every mutation (`POST/PUT/DELETE` orders, leverage, margin mode). `read_only` blocks all exchange writes; `close_only` permits only `reduce_only` closes and non-protective order cancellations; `live` requires verified per-user Delta credentials + typed `ENABLE LIVE TRADING`.
