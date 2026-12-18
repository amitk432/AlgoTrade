# Generated source inventory

React route declarations including the fallback (16)

- `/`
- `/dashboard`
- `/backtesting`
- `/gold`
- `/gold/backtest`
- `/gold/paper`
- `/delta-neutral`
- `/algo-trade`
- `/portfolio`
- `/portfolio/active`
- `/portfolio/history`
- `/risk`
- `/system-health`
- `/profile`
- `*`
- `/auth/google/callback (top-level callback)`

| Path | Files | Modules |
|---|---:|---|
| `frontend/src/pages` | 11 | AlgoTradePage.tsx, AuthPage.tsx, Backtesting.tsx, DashboardPage.tsx, DeltaNeutralPage.tsx, GoldPage.tsx, Mt5AlgoPage.tsx, PortfolioPage.tsx, PortfolioRiskPage.tsx, ProfilePage.tsx, SystemHealthPage.tsx |
| `frontend/src/components` | 38 | backtesting/BacktestCurrency.ts, backtesting/GoldBacktest.tsx, backtesting/GoldOptionsBacktest.tsx, backtesting/Mt5Backtest.tsx, backtesting/Mt5Connections.tsx, backtesting/OptionsFeedKpis.tsx, backtesting/RunAnalytics.tsx, backtesting/StraddleBacktest.tsx, backtesting/StraddleStopsPanel.tsx, backtesting/StraddleTradeLog.tsx, backtesting/TradeProcessModal.tsx, backtesting/goldStraddleAdapter.ts, backtesting/scheduledExitTotals.ts, backtesting/straddleAsset.ts, forms/EmailAlertsForm.tsx, forms/MarginField.tsx, forms/NvidiaNimConfig.tsx, forms/PremiumField.tsx, forms/premiumThresholds.ts, modals/AiAdvisorModal.tsx, modals/ProfileModals.tsx, modals/profileConfirmPresets.ts, ui/BalanceVisibility.tsx, ui/Calendar.tsx, ui/CommandPalette.tsx, ui/ConfirmDialog.tsx, ui/CustomSelect.tsx, ui/EmergencyStopControl.tsx, ui/Icon.tsx, ui/MarketTicker.tsx, ui/ModalBackdrop.tsx, ui/TableControls.tsx, ui/ThemeSwitch.tsx, ui/TimePicker.tsx, ui/TradingModeControl.tsx, ui/Workspace.tsx, ui/WorkspaceViews.tsx, visuals/OptionChainScene.tsx |
| `frontend/src/api` | 11 | aiApi.ts, algoApi.ts, authApi.ts, axios.ts, backtestApi.ts, dashboardApi.ts, goldApi.ts, mt5AlgoApi.ts, mt5ConnectionApi.ts, portfolioApi.ts, profileApi.ts |
| `backend/app/routes` | 13 | ai_route.py, algo_route.py, auth_route.py, backtest_route.py, dashboard_route.py, delta_neutral_route.py, gold_route.py, mt5_algo_route.py, mt5_connection_route.py, mt5_route.py, portfolio_route.py, profile_route.py, settings_route.py |
| `backend/app/backtesting` | 4 | btc_straddle.py, gold_options_straddle.py, portfolio.py, reports.py |
| `backend/app/services` | 22 | algo_engine.py, auth_service.py, backtest_exports.py, backtest_services.py, backtest_timelines.py, dashboard_service.py, delta_credentials.py, email_charts.py, email_notifications.py, email_theme.py, finance_math.py, gold_options_runs.py, gold_perpetual_runs.py, mailer.py, nvidia_nim.py, option_ticks.py, portfolio_services.py, tick_import.py, tick_preflight.py, tick_refresh.py, trading_permissions.py, user_services.py |
| `backend/app/workers` | 7 | algo_loop.py, backtest_tasks.py, mt5_tasks.py, portfolio_loop.py, portfolio_tasks.py, protection_loop.py, worker.py |
| `backend/app/integrations` | 3 | delta_exchange/authentication.py, delta_exchange/client.py, delta_exchange/ws_feed.py |
| `backend/app/schemas` | 8 | ai_schemas.py, algo_schemas.py, auth_schemas.py, backtest_schemas.py, mt5_algo_schemas.py, mt5_connection_schemas.py, portfolio_schemas.py, profile_schemas.py |
| `backend/app/strategies` | 1 | btc_atm_straddle.py |
| `backend/app/repositories` | 3 | backtest_repository.py, strategy_repository.py, user_repository.py |

## Persistence

Current ORM tables (19)

- `active_trade_snapshots`
- `algo_execution_logs`
- `algo_strategies`
- `algo_trade_cycles`
- `audit_events`
- `backtest_timelines`
- `backtests`
- `delta_trade_records`
- `email_otps`
- `live_option_candles_1m`
- `mt5_algo_events`
- `mt5_algos`
- `mt5_connections`
- `mt5_intents`
- `mt5_market_bars`
- `portfolio_daily_snapshots`
- `strategys`
- `user_sessions`
- `users`

Alembic revisions (33)

- `001_initial.py`
- `002_user_tokens.py`
- `003_user_profiles_auth.py`
- `004_portfolio_tracking.py`
- `005_drop_unused_stubs.py`
- `006_backtest_records.py`
- `007_profile_premium_thresholds.py`
- `008_nvidia_nim_ai.py`
- `009_balance_protection.py`
- `010_dashboard_algo_trade.py`
- `011_algo_cycles_leverage.py`
- `012_balance_protection_trailing.py`
- `013_algo_sl_tp_units.py`
- `014_trading_journal.py`
- `015_separate_breakeven_trailing.py`
- `016_user_smtp_notifications.py`
- `017_user_digest_schedule.py`
- `018_breakeven_unit.py`
- `019_trailing_units.py`
- `020_trading_permissions.py`
- `021_trading_defaults.py`
- `022_digest_time.py`
- `023_disable_tp_on_trailing.py`
- `024_protection_max_loss_unit.py`
- `025_backtest_timelines.py`
- `026_snapshot_owner_sampled_index.py`
- `027_algo_exit_thresholds.py`
- `028_algo_strategy_uid.py`
- `029_algo_edited_at.py`
- `030_central_email_alerts.py`
- `031_drop_user_smtp_columns.py`
- `032_drop_margin_mode_columns.py`
- `033_mt5_connections.py`

FastAPI OpenAPI methods (125) are listed in [API endpoint inventory](API_ENDPOINT_INVENTORY.html). FastAPI framework routes also serve `/openapi.json`, `/docs`, `/docs/oauth2-redirect` and `/redoc`.
