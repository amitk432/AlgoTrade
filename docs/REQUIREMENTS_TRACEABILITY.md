# Requirements Traceability Matrix (`PRD.md`)

| Req ID | Requirement | Module | Frontend | Backend | DB / Store | Status | Verification |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **FR-1.1** | Multi-mode auth (Email/OTP, Google/Supabase, Operator) | Auth | `AuthPage.tsx`, `authApi.ts` | `auth_route.py`, `auth_service.py` | `users`, `user_sessions` | Implemented | Pytest auth tests |
| **FR-1.2** | Per-user trading defaults (TZ, currency, lots, SL/TP %) | Profile | `ProfilePage.tsx`, `ProfileModals.tsx` | `profile_route.py`, `profile_schemas.py` | `users` | Implemented | Pytest profile validation |
| **FR-1.3** | Encrypted Delta & NVIDIA NIM credentials | Vault | `ProfileModals.tsx` | `delta_credentials.py`, `nvidia_nim.py` | `users` | Implemented | Pytest encryption tests |
| **FR-1.4** | Global balance visibility masking | Shell | `App.tsx`, `DashboardPage.tsx`, `PortfolioPage.tsx` | N/A (client state) | `localStorage` | Implemented | UI verification |
| **FR-2.1** | Account & Trading Snapshot | Dashboard | `DashboardPage.tsx` | `dashboard_service.py` | `users`, `portfolio_*`, `algo_*` | Implemented | API & UI check |
| **FR-2.2** | BTC Sideways & Hedge Readiness | Dashboard | `DashboardPage.tsx` | `dashboard_service.py` | Delta public tickers | Implemented | API check |
| **FR-2.3** | Persisted Trade History | Dashboard | `DashboardPage.tsx` | `dashboard_service.py` | `portfolio_orders` | Implemented | API check |
| **FR-2.4** | AI Account Coach | Dashboard | `AiAdvisorModal.tsx` | `dashboard_route.py`, `ai_advisor.py` | `users` | Implemented | Unit test + API |
| **FR-3.1** | Hybrid Tick + 1m Candle Replay | Strategy Backtest | `StraddleBacktest.tsx` | `option_ticks.py`, `btc_straddle.py` | DuckDB (`READ_ONLY`) | Implemented | Pytest backtest suite |
| **FR-3.2** | Strategy & Cost Parameters (% SL/TP default) | Strategy Backtest | `StraddleBacktest.tsx`, `Calendar.tsx` | `backtest_schemas.py` | PostgreSQL | Implemented | Pytest validation |
| **FR-3.3** | Analytics, Ledger & Saved Backtests | Strategy Backtest | `RunAnalytics.tsx` | `backtest_route.py`, `backtest_tasks.py` | `backtests` | Implemented | Pytest persistence |
| **FR-4.1** | Multi-Range Parameter Sweep & Preview | Optimization | `BacktestAutomations.tsx` | `automation.py`, `backtest_route.py` | `automation_batches` | Implemented | Pytest automation |
| **FR-4.2** | Ranking, `.csv.gz` Export & Replay Handoff | Optimization | `BacktestAutomations.tsx` | `backtest_route.py` | `backtest_exports` | Implemented | Pytest export |
| **FR-5.1** | Algo Strategy Builder (Leverage, Margin, Filters) | Algo Trading | `AlgoTradePage.tsx` | `algo_route.py`, `algo_engine.py` | `algo_strategies` | Implemented | API & UI check |
| **FR-5.2** | Performance Graphs, Cycle History & Audit Logs | Algo Trading | `AlgoTradePage.tsx` | `algo_engine.py` | `algo_trade_cycles`, `algo_execution_logs` | Implemented | API & UI check |
| **FR-6.1** | Reconciled Day-Wise Balance Ledger | Portfolio | `PortfolioPage.tsx` | `portfolio_services.py` | `portfolio_orders`, `portfolio_fills` | Implemented | Pytest portfolio |
| **FR-6.2** | Live Positions, Realizable UPNL, 1m Track, Order Ticket | Portfolio | `PortfolioPage.tsx` | `portfolio_services.py`, `portfolio_route.py` | `active_trade_snapshots` | Implemented | Live `/api/portfolio/active` |
| **FR-6.3** | Filterable & Exportable Trade History | Portfolio | `PortfolioPage.tsx` | `portfolio_services.py` | `portfolio_orders`, `portfolio_fills` | Implemented | API check |
| **FR-6.4** | Live Option Chain | Portfolio | `PortfolioPage.tsx` | `portfolio_services.py` | Delta tickers | Implemented | Pytest option chain |
| **FR-7.1** | Hard Combined Loss Limit (10s Beat + Refresh) | Protection | `ProfileModals.tsx`, `ProfilePage.tsx` | `portfolio_services.py`, `portfolio_tasks.py` | `users` | Implemented | Unit test |
| **FR-7.2** | Portfolio Trailing SL & Breakeven Profit Lock | Protection | `ProfileModals.tsx`, `ProfilePage.tsx` | `portfolio_services.py` | `users` | Implemented | Unit test (`PASS`) |
| **FR-8.1** | Context-Aware NVIDIA NIM AI Advisor | Shared AI | `AiAdvisorModal.tsx` | `ai_route.py`, `ai_advisor.py` | `users` | Implemented | Pytest NIM tests |
| **NFR-1** | Delta Exchange UPNL & SL/TP Parity | Portfolio | `PortfolioPage.tsx` | `portfolio_services.py` | Delta API | Implemented | Live snapshot verified |
| **NFR-2** | Responsive Desktop & Mobile UI | Global | `style.css`, `App.tsx` | N/A | N/A | In Progress | Redesign in Stage 4 |
| **NFR-3** | Async NullPool + Celery Worker Isolation | Backend | N/A | `database.py`, `worker.py` | PostgreSQL / Redis | Implemented | Config verified |
| **NFR-4** | Encrypted Secrets & Auth Isolation | Security | `axios.ts` | `security.py`, `encryption.py` | `users` | Implemented | Pytest security |
