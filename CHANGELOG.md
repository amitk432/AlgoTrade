# Changelog — Delta Research

## Unreleased — Trading Modes, Execution & Security Fixes
### Added
- **Trading mode** (`read_only` / `close_only` / `live`) per account, enforced on every Delta order, cancel, edit and leverage call; header control with typed `ENABLE LIVE TRADING` confirmation; `audit_events` table (migration `020`). **All accounts start in `close_only`: live algos stop opening new cycles until live trading is enabled.**
- Docs: `docs/PROJECT_AUDIT.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/FEATURE_DECISIONS.md`.

### Fixed
- **Backtest fills were optimistic:** stop-loss, breakeven and trailing exits now fill at the observed premium instead of the threshold; peak P&L starts from the first quote, so a 0 activation no longer arms a floor on a losing trade. Sweep script matches. Past saved backtests are unchanged; rerun to compare.
- **Fee model unified:** live protection, live algos and backtests now share one rule (`finance_math.option_fee_per_btc`): taker rate × underlying notional, capped at 10% of premium, **plus 18% GST**. Live uses the product's `taker_commission_rate` when Delta returns it, else 1.5 bps (was 1.1 bps live / 1.5 bps backtest). An unknown spot now charges the premium cap instead of assuming $60,000. Live algo net P&L now subtracts fees (it previously did only in paper). Automation backtests pass spot so breakeven floors include fees. Backtest fees rise ~18% from GST.
- **Algo entries at fill price:** a cycle's entry credit, entry legs and the "Straddle Executed" email now use Delta's `average_fill_price` (live) or the best bid (paper, or when no fill is reported) instead of mark; mark is stored alongside. Paper P&L therefore starts at minus the bid/ask spread, as it would for real.
- **UI fixes:** algo form number fields can be cleared and accept values like `0.8` (they snapped back to defaults); Risk Center shows a loading state instead of $0 exposure while positions load; Strategy Compare selection no longer inverts when unchecking a default run; every page has its own browser-tab title; the AI advisor's "configure" button opens the AI keys tab instead of Delta keys.
- **Emergency stop rebuilt:** a **Stop** button in the header (every page) opens a dialog: *pause algos and cancel entry orders*, or also *close every open position* (type `CLOSE ALL`). Pausing waits for any algo tick mid-entry, so nothing enters after the stop; stop-loss and reduce-only orders are never cancelled; each failure is reported in the dialog and the email; an `emergency_stop` audit event is written. `POST /api/algos/emergency-stop` accepts `{"flatten": true}`.
- **Price band on algo entries:** live straddle legs are sold with an IOC limit no worse than mark − `ENTRY_PRICE_BAND_PCT` (default 5%), rounded up to the product tick. If either leg doesn't fully fill inside the band, the entry is abandoned and whatever filled is closed (one attempt per day, as before). Exits and balance-protection closes stay market orders on purpose.
- **Order tags & reconciliation:** algo entry, unwind and exit orders carry a `client_order_id` (`dr<cycle>-e|u|x-<product>`), stored in the cycle's order log. A rejected tagged exit is resent once without the tag. A live cycle whose legs are no longer on Delta for more than 2 minutes (closed by hand, elsewhere, or settled) is closed with status `reconciled`, last mark-to-market P&L, a log entry and an email, instead of staying open forever.
- **Algo execution:** entry intent committed before live orders; partial exits keep the cycle open and alert; paused algos still manage exits; ATM expiry honours daily/next-day/weekly and skips expiries < 10 min from settlement; `/evaluate` takes an advisory lock; algos with open cycles can't be deleted; manual straddle undoes the accepted leg on partial failure.
- **Protection:** peak/floor reset when the open position set changes; only live algo cycles are closed on trigger.
- **Security:** atomic OTP attempt counting; OAuth/Supabase linking requires a verified email; backtest endpoints owner-scoped; password reset revokes sessions; nginx rate-limits auth endpoints.

### Changed
- Digests and portfolio snapshots run on the `celery` queue; only `run_active_algos` is on `realtime`. The `protection` service writes a heartbeat used by its healthcheck.

## 2026-12-04 (2) — Protection Exit Cost, 250ms Loop & Delta Rate Limits
### Fixed
- **Hard loss limit under-counted the exit:** a `-$50` limit triggered at `-$52.40` quoted but realized `-$61.68`. The limit now uses **net exit P&L** = P&L from walking the live L2 order book for the position size (`book_exit_price`, `_attach_realizable_exit`) minus estimated round-trip fees.
- **Deploy 502s:** `frontend/nginx.conf` re-resolves `backend` through Docker DNS (`resolver 127.0.0.11`), so a recreated backend no longer breaks the API until nginx restarts.

### Changed
- **Balance protection every 250 ms** in a new always-on `protection` service (`app/workers/protection_loop.py`, `PROTECTION_INTERVAL_MS`), replacing the 1s Celery Beat task. Uses a persistent DB pool and keep-alive HTTPS client.
- **Delta API rate limits** (20,000 units / 5 min; per user authenticated, per IP public): position polling is capped at ≤30% of each user's quota (floor 150 ms); public L2 book fetches are cached 200 ms and shared across users within a per-IP token budget; HTTP 429 raises `RateLimited` and pauses that account until `X-RATE-LIMIT-RESET`.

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
