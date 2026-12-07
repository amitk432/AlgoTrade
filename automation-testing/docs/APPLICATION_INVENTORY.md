# Application Inventory — Delta Research

**Source:** Verified directly against `backend/`, `frontend/`, `PRD.md`, and `README.md`.

## 1. Frontend Modules
1. `/` & `/dashboard` — `DashboardPage` (Account Snapshot, Sideways Hedge Readiness, Gold Watch, AI Coach, Trade History)
2. `/backtesting` — `Backtesting` (`StraddleBacktest` for BTC Options & `GoldBacktest` when `?asset=gold`)
3. `/gold` & `/gold/backtest` — `GoldPage` (XAUTUSD Market & Coverage + Dedicated Gold Candle Backtester)
4. `/option-buying` — `OptionBuyingPage` ($2–$10 Premium after 14:30 IST -> 20x+ Breakout Scanner + BTC Spot Move Reason)
5. `/automation` — `BacktestAutomations` (Multi-Range Parameter Optimization Sweep)
6. `/data-explorer` — `DataExplorerPage` (Dynamic DuckDB Archive Coverage Explorer)
7. `/algo-trade` — `AlgoTradePage` + `GoldPaperAlgosPanel` (Combined BTC Options Algos & Gold XAUTUSD Paper Trading; `/gold/paper` redirects to `/algo-trade?asset=gold`)
8. `/strategy-builder` — `AlgoTradePage` (Dedicated BTC Strategy Builder)
9. `/portfolio` — `PortfolioPage` (Overview: Day-wise Balance Ledger & Day-detail Modal)
10. `/portfolio/active` — `PortfolioPage` (Live Positions, 1m Intraday P&L, Live Order Ticket)
11. `/portfolio/history` — `PortfolioPage` (Synced Fills & Order History + CSV Export)
12. `/portfolio/chain` — `PortfolioPage` (Calls | Strikes | Puts Option Chain + ATM Straddle Ticket)
13. `/risk` — `PortfolioRiskPage` (Net Portfolio Greeks, Margin Utilization, Expiry Concentration, Spot Shocks)
14. `/journal` — `JournalPage` (Trading Journal CRUD, Mistake Tags, Lessons Learned, CSV)
15. `/testing` — `TestingPage` (Local Automated Verification Reference)
16. `/profile` — `ProfilePage` (Preferences, Trading Defaults, Encrypted Delta & NIM Keys, Balance Protection)
17. `/system-health` — `SystemHealthPage` (Service Status, Celery Schedules, Archive Status)

## 2. Backend Stack
- **FastAPI** (`76` OpenAPI operations across `ai`, `algo`, `auth`, `backtest`, `dashboard`, `journal`, `portfolio`, `profile`, `settings`, `health`)
- **PostgreSQL / Supabase** (`NullPool` + Alembic `001`–`014`)
- **DuckDB (`READ_ONLY`)**: `trades.duckdb`, `delta_candles_1m.duckdb`, `deribit_daily_usd.duckdb` (`2020-02-04` to `2026-11-28`)
- **Celery + Redis**: `track-active-portfolio-1m` (60s), `check-balance-protection-10s` (10s), `worker_prefetch_multiplier=1`, `task_acks_late=True`
