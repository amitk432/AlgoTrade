# Changelog — Delta Research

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
