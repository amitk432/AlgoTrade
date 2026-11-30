# Delta Research — Feature Enhancements

This document records all functional and UX enhancements implemented during the Delta Research platform transformation.

## Priority 1 — Core Trading & Risk Enhancements

1. **Portfolio Risk Center (`/risk`)**
   - File: `frontend/src/pages/PortfolioRiskPage.tsx`
   - Centralized view of combined Unrealized P&L, margin utilization, net portfolio Greeks (Δ, Θ, ν, Γ), Balance Protection guardrails, expiry concentration breakdown, and BTC spot shock scenarios (-5% to +5%).
2. **Historical Data Explorer (`/data-explorer`)**
   - File: `frontend/src/pages/DataExplorerPage.tsx`
   - Dynamically visualizes verified DuckDB archive coverage (`start_date` → `end_date`, Delta ticks, Deribit USD-converted ticks, 1m option/index bars), proportional coverage bar, and a filterable/searchable daily coverage ledger.
3. **Strategy Comparison (`/compare`)**
   - File: `frontend/src/pages/StrategyComparePage.tsx`
   - Side-by-side comparison of up to 4 saved Strategy Backtests on Net P&L, Return %, Max Drawdown, and Trades.
4. **System Health & Ops (`/system-health`)**
   - File: `frontend/src/pages/SystemHealthPage.tsx`
   - Displays execution mode (`PAPER` vs `LIVE`), Delta Exchange connectivity, DuckDB archive status, Celery Beat schedule overview, and Balance Protection status.
5. **Emergency Stop for Active Algos**
   - Backend: `POST /api/algos/emergency-stop` in `backend/app/routes/algo_route.py`
   - Frontend: `emergencyStopAlgos()` in `frontend/src/api/algoApi.ts` and Emergency Stop button in `AlgoTradePage.tsx`. Pauses all active algos immediately with audit logging without closing open positions.

## UX & Productivity Enhancements

6. **Collapsible Terminal Sidebar + Notification Center + Command Palette (`⌘K` / `Ctrl+K`)**
   - Files: `frontend/src/App.tsx`, `frontend/src/components/ui/CommandPalette.tsx`, `frontend/src/style.css`
   - Grouped terminal navigation, stacked/centered expand button when collapsed with hover tooltips, in-app Notification Center popover, and keyboard-accessible Command Palette.
7. **Option Chain Redesign Polish**
   - File: `frontend/src/pages/PortfolioPage.tsx`
   - Calls | Strikes | Puts layout with ATM highlighting, ITM shading (`chain-itm-call`, `chain-itm-put`), live 5s poll indicator, and fixed "Backtest ATM Straddle →" navigation to `/backtesting`.
8. **Saved Backtests Management**
   - Individual deletion (`DELETE /api/backtests/saved/{backtest_id}`), compact readable IDs, and hover config tooltips.
9. **Algo Trading Modal & Compact Table**
   - Modal popup for Create/Edit Algo Strategy, icon-based row actions (View, Activate/Deactivate, Check Now, Edit, Delete), and zero horizontal scrolling on the Saved Algos table.
