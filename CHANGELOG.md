# Changelog — Delta Research

## 2026-12-04 — Live Trading Safety & Worker Isolation
### Fixed
- **Protection starved by backtests:** Beat tasks now run on a dedicated `realtime` queue and `realtime-worker` (which also runs Beat); the backtest `worker` consumes only `celery`. Local non-Docker runs must include `-Q celery,realtime`.
- **Live algo managed the whole account:** `evaluate_algo_cycle` now only evaluates and closes its open cycle's call/put legs (`_cycle_positions`); unrelated positions no longer trigger its SL/TP, get closed by it, or block entry.
- **One-legged straddle entries:** entry orders are checked per leg; on failure, filled (or timeout-but-filled) legs are flattened reduce-only, the algo is marked `error`, an `Entry Failed` email is sent, and no retry happens that day (`_legs_to_unwind`, `_unwind_failed_entry`).
- **Serial 1s worker tick:** protection, algos, and digests are now separate Beat tasks (`check-balance-protection-1s`, `run-active-algos-1s`, `send-scheduled-digests-1m`); accounts and algos are evaluated concurrently (8 at a time) in their own transactions, guarded by Postgres advisory locks so overlapping ticks can't double-enter or double-check.
- **Docs:** README/PRD/docs updated for migrations `001`–`019`, actual 1s schedule, `/api/algos` prefix, and previously undocumented Journal, Quant Lab, Risk Center, System Health, and SMTP digest features.

## 2026-12-01 — Option Buying Scanner, Risk Center, Data Explorer & Algo %/Points SL/TP
### Added
- **Option Buying Backtest Module (`/option-buying`)**: Added `POST /api/backtests/option-buying` (`option_buying.py`, `OptionBuyingPage.tsx`) scanning historical `$2–$10` premiums after `14:30 IST` across selectable Sunday–Saturday days for `20x+` breakouts, with sorting, CSV export, and 1m BTC spot movement & move-reason analysis.
- **Algo Trading `% Entry` / `Points` SL & TP** (`013_algo_sl_tp_units.py`, `algo_engine.py`, `AlgoTradePage.tsx`): Combined Stop Loss and Take Profit now support Percentage of entry premium (`600 + 400 = 1,000 pts` at `50%` = `$50.00` for `100` lots), Points, or USD, plus modal Create/Edit dialog and icon-based row actions.
- **Portfolio Risk Center (`/risk`)**, **Historical Data Explorer (`/data-explorer`)**, **Global Command Palette (`⌘K` / `Ctrl+K`)**, and **Saved Backtests Individual Delete** (`DELETE /api/backtests/saved/{backtest_id}`).
- **Worker & Docs**: Added `worker_prefetch_multiplier = 1` & `task_acks_late = True` in `worker.py`; added `docs/PERFORMANCE_REPORT.md` and `docs/FEATURE_ENHANCEMENTS.md`.

### Fixed
- **Collapsed Sidebar Expand Icon**: Stacked `.sidebar-head` vertically when `.app-shell.is-collapsed` so the `>` expand button and brand mark are never clipped, and added hover tooltips on collapsed links.
- **Option Chain**: Added ITM strike shading, live `5s poll` indicator, and fixed `"Backtest ATM Straddle →"` navigation to `/backtesting`.

## 2026-11-30 — Master Audit, Financial Parity, Design System & Enhancements
### Added
- **Portfolio Protection Trailing Stop-Loss & Breakeven Profit Lock** (`012_balance_protection_trailing.py`, `portfolio_services.py`, `ProfileModals.tsx`, `ProfilePage.tsx`, `DashboardPage.tsx`).
- **Centralized Financial Math** (`backend/app/services/finance_math.py`, `frontend/src/utils/finance.ts`) and unit tests (`backend/tests/unit/test_finance_and_protection.py`).
- **Trading Terminal Shell Redesign** (`style.css`, `App.tsx`): dark-first palette (`#080D16` / `#0D1420` / `#111B2A` / `#38BDF8` / `#22C55E` / `#F87171`), collapsible desktop sidebar, mobile navigation drawer, `PAPER MODE` / `LIVE READY` badge, In-App Notification Center, and `Portfolio Protection` status card on Dashboard.
- **New Views & Safety Controls**: `SystemHealthPage` (`/system-health`), `StrategyComparePage` (`/compare`), and **Algo Emergency Stop** (`POST /api/algos/emergency-stop` + UI button).

### Fixed
- **Option UPNL Calculation Parity:** Switched option exit valuation to realizable `best_bid` (long) / `best_ask` (short) matching Delta Exchange India UI.
- **SL vs. TP Classification & Approx USD:** Forwarded `stop_order_type` so `take_profit_order` is never mislabeled as Stop Loss, and summed per-position SL/TP USD across heterogeneous lot sizes.
- **Mobile Responsiveness:** Constrained `.page`, `.stack`, `.panel` CSS grids (`minmax(0, 1fr)`), `.portfolio-toolbar .cselect` width, and 2-column mobile KPI padding.
- **Concurrency & Code Quality:** Added per-user `asyncio.Lock` + partial-closure state preservation in `evaluate_balance_protection`; resolved all 13 `ruff` lint errors.
