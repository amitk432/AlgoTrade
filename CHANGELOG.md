# Changelog — Delta Research

## 2026-12-26 — Simpler live order ticket

- The ticket now sells a BTC or Gold straddle or strangle, like the algos: pick the asset, expiry, call and put strike, lots, and market or limit. It shows the exact contracts, lot split and premium before you submit.
- Removed product IDs, the open position list, Buy, Reduce-only and Leverage. Close or reduce a trade from Positions. Leverage is set to the highest Delta allows for each contract, as algo entries do.
- Market is now the default order type.

## 2026-12-26 — Refresh animation

- Refresh, sync and retry icons turn while the data loads.

## 2026-12-26 — Lot balancing is set per algo

- Removed "Equal-premium lot balancing" from Settings. The "Normalize CE/PE Lots" option in each algo now decides by itself. The manual order ticket keeps its own switch, off by default. The old `users.lot_balancing_enabled` column is no longer used.

## 2026-12-26 — New icon and update page

- The Delta mark is now the browser tab icon, phone home screen icon, sign-in and menu logo, and email logo.
- The page shown during a release is redesigned to match the app. It says what happens to open positions, and opens the app when the update is done. `deploy/release.sh` now also installs this page on the server.

## 2026-12-26 — Breakeven stop fix, combined trade history

- Breakeven now locks only after P&L has been above the breakeven level (fees + buffer). Before, a low activation level could close a trade at once for being "below" a floor it had never reached. Applies to live and paper algos, account balance protection and both backtests.
- The settings card in Execution history shows the breakeven or trailing stop that closed the trade, so it no longer contradicts the exit reason.
- Trade & order history combines a call and put placed together into one straddle or strangle row that opens to its legs. The CSV still has one line per order.
- Closes sent through the API now save their reason with the order (migration 041 links the latest one already recorded per user). Older ones show "Closed by API".
- The automatic 50% SL / 50% TP on live positions is now optional and off for everyone (migration 042). Turn it on in Settings → Balance protection. While it is off, a manual position with no exchange stop has no automatic stop.
- Equal-premium lot balancing is off by default and was switched off for every account and algo (migration 042). Algos trade equal lots per leg; total size is unchanged. Turn it on in Settings → Trading defaults.
- The algo form asks to discard changes only when something was changed.

## 2026-12-26 — Faster live stop checks

- Live checks request positions and quotes together and judge SL, TP and trailing on the newest streamed price.
- Account balance protection reads open legs from the live stream instead of downloading the full option chain.
- Unfilled exit legs are looked up together, and final P&L no longer waits on the 60-second fills cache.

## 2026-12-26 — Trade settings in history, pop-up and table fixes

- Each trade now saves its algo's SL, TP, trailing and breakeven settings at entry (`entry_settings`, migration 040). Hover the algo name in Execution history to see them. Past trades are filled in only when the algo has not been edited since.
- Clicking outside a pop-up no longer closes it. Use its buttons or Escape. Menus and date, time and select lists still close.
- Shorter algo info pop-up. Table rows no longer show through the column headers, the daily ledger has no inner scroll box, and the trading-mode badge is readable.

## 2026-12-26 — One table header theme, number field fix

- Total Lots keeps what you type. It used to turn "1" into "2" at once, so "15" became "25". Clearing a Gold backtest field no longer refills its default.
- Every table header now has the same size, weight, color, case and spacing, and number columns line up with their headers. The rules are in `Design.md`, and `frontend/tests/tableHeaders.test.ts` enforces them.
- The Fibonacci "Min swing size" field now accepts its own default (0.25).

## 2026-12-25 — Production readiness

- Repeated order, straddle and close requests are recognised by `Idempotency-Key` (migration 039). Delta 5xx errors are treated as unknown outcomes and no longer pause balance protection for 5 minutes.
- Passwords use Argon2id and upgrade at sign-in. One-time codes are never returned or logged unless `DEV_EMAIL_OTP=true`; without SMTP, sign-up and password reset fail with 503.
- Lighter `/api/algos` and dashboard queries, new `GET /api/algos/cycles`, compressed assets, smaller fonts, security headers and wider rate limits.
- Request IDs, JSON logs, `/api/ready`, `/api/metrics`, clean worker shutdown, automatic release rollback, and backup and restore scripts. See [the final report](docs/engineering/FINAL_REPORT.md).

## 2026-12-18 — MT5 multi-broker connections and algorithmic trading

- Added account connections for XM, Exness, IC Markets, Pepperstone and custom brokers, with encrypted credentials, per-account Windows connector pairing, incremental PostgreSQL candles and observed quotes.
- Added MT5 algo workspace with paper EMA execution and gated native live execution intents, reconciliation and mandatory risk controls.
- Added additive migration 033. Live execution remains disabled until native demo and broker validation.

## 2026-12-18 — XM / MT5 offline research MVP (development)

- Added the fourth Backtesting asset, `/backtesting?asset=mt5`, with fixture/offline data configuration, queued runs, analytics, trade ledger and CSV export.
- Added a separate native Windows read-only MT5 collector and validated immutable Parquet import. Added a Decimal linear CFD replay engine with explicit cost and margin assumptions.
- Added a dedicated MT5 Celery queue and private saved `MT5-*` records using the existing database schema. Feature remains disabled by default.
- Local fixture and regression verification recorded in [the MT5 report](docs/mt5/IMPLEMENTATION_REPORT.md). Authorized HP and Oracle deployments completed with successful synthetic queued replay and PostgreSQL persistence on both. Actual XM connection and broker-specific validation remain pending.

## 2026-12-16 — Central Email Service, Margin-Mode Sync & Algo UI Fixes (PRs #16–#24)
### Added
- **One app email service** (`app/services/mailer.py`, #20). Every email (sign-up and password-reset OTPs, trade and protection alerts, emergency stops, digests) is sent as `Delta Research <info@amitkumartech.in>` with Reply-To set; the sender is fixed in code. Transport is Brevo SMTP, with an optional Mailjet fallback (`SMTP_FALLBACK_*`) used only when the primary could not be reached or rejected the login, so nothing is sent twice. `SMTP_FROM` is removed.
- **Email notifications panel** in Settings: alerts on/off (on by default), digest schedule (15 min to 7 days, or daily at an IST time), test email and send-digest-now (one per minute per account). New routes `PUT /api/profile/email-alerts`, `POST /api/profile/email-alerts/test`, `POST /api/profile/email-alerts/digest-now`.
- **Margin mode for live algos** (#18): each algo has Portfolio / Cross / Isolated; the engine tries to switch the Delta account 1–2 minutes before entry and again just before orders go out. **Settings → Margin mode** switches the account by hand (Live mode only, audited) and shows the mode Delta reports (`GET|PUT /api/profile/margin-mode`, #19).
- **Margin Mode line in every algo email** (#23): *Cross (confirmed on Delta)*, *Cross requested; switch failed (…)*, or *Isolated (paper: account mode not changed)*.
- **Strategy UUIDs** (`algo_strategies.strategy_uid`, backend only, migration `028`) and **recorded exit thresholds** (`algo_trade_cycles.exit_thresholds`, migration `027`): SL/TP are fixed at entry and reused on later ticks (#16).
- `backend/scripts/send_sample_emails.py`: sends one sample of every email type (2 OTPs, 16 alerts, digest) with made-up data (#21).

### Changed
- **Alerts go to each account's own email.** Per-user SMTP is retired: the settings form is gone, `/api/profile/smtp*` return `410 Gone` (#20), and migration `031` drops the old columns (#22). Migration `030` turns alerts on for accounts that never set up SMTP; an explicit "off" is kept.
- **A margin-mode switch never blocks or changes a trade** (#23): if Delta refuses, the algo logs it and enters in the account's current mode (`blocked_margin_mode` is gone).
- **Gold algos default to Cross margin**; Portfolio is not offered for Gold because Delta does not allow it. Migration `029` moves existing Gold algos off Portfolio (#18).
- **Saved algos newest first** by last edit or creation (`edited_at`, migration `029`); sort dropdown removed; search in the panel header on the right (#18, #24).
- Pop-ups no longer scroll sideways; older cycles show ≈ SL/TP estimates; the history exit label moved into the status tooltip; execution logs start collapsed (#17).
- Settings → Connections card aligned; README fully rewritten for the current app.

### Fixed
- **Margin-mode change failed with `bad_schema`**: the request now sends the account's own user id (`subaccount_user_id`, from `GET /v2/profile`, falling back to `/v2/sub_accounts`) and skips the call when Delta already reports the target mode (#19).

## 2026-12-15 — Warm Glass Redesign & Production Stability (PRs #12–#15)
### Added
- **Warm Glass design system** across every page, login and emails (#12): frosted panels, status tooltips explaining each status, info tips in a portal, a notification centre with unread count, OTP emails with an HTML version, Last 7 / Last 30 days performance filters, and "Gold" instead of the XAUT ticker in the UI.
- Saved backtest runs are shared with all users; only the creator can delete one (#12).
- Gold and BTC straddle backtests share one engine; micro-OCI runtime (`portfolio-scheduler` replaces Celery Beat on the 1 GB VM).

### Fixed
- **503s from CPU starvation:** algos ticking together now share one option-chain download per asset instead of one per algo (#13).
- **503s from oversized saved runs:** opening or saving a backtest result over 25 MB returns HTTP 413 instead of loading it into memory (#14).
- Quieter Delta request logging (httpx at WARNING), index on `active_trade_snapshots(owner_key, sampled_at)` (migration `026`), unused chart removed (#15).

## 2026-12-12 — Strict Straddle Entry, Auto Leverage, Gold Backtest Parity & Email Redesign (PRs #3–#11)
### Added
- **Auto max leverage per leg** for BTC and Gold algos, live and paper: 100 / initial margin % from Delta's product data (200x on near BTC expiries, 100x on later ones and Gold); the saved value is only a fallback (#11).
- **Gold options backtest parity with BTC** (KPIs, stops panel, trade log, replay, saved runs, AI Advisor); Gold runs saved in `backtests` (#4).
- Algo performance follows the selected algo and period (All time / year / month / week), uses every cycle, and adds avg win, avg loss and profit factor (#6–#8).
- Lime Ledger redesign with GSAP motion, honouring reduced motion; mouse-follow effects later removed (#9, #10).

### Changed
- **Option fees follow Delta India's schedule:** 1 bp of notional, capped at 3.5% of premium, plus 18% GST (was 1.5 bps / 10%); a product's own taker rate still wins live (#4).
- Alert emails redesigned with corrected labels (digest open P&L, reconcile at last MTM, fee sign, peak capture) (#6).
- CI actions moved to Node 24 (#3).

### Fixed
- **Never leave a single straddle leg:** both order books must show enough bids inside the entry band before any order; legs go one at a time, thinner book first; a second-leg failure unwinds the first (#5).

## 2026-12-10 — Trading Modes, Execution & Security Fixes (PR #2 and direct commits 7–9 Dec)
### Added
- **Rate-limit-safe Delta polling:** paginated history cached 60 s per user; protection loop at 200 ms within its quota share; themed confirm dialogs for major actions; Emergency Stop renders in a portal.
- **Gold (XAUT) options algos, live and paper**, with straddle backtesting; trading defaults; daily digest time (`digest_time_ist`, 09:00 IST default); responsive email templates with inline charts and AI briefs; *disable TP once trailing SL activates*.
- Single-loop `algo_loop` replaces the Celery realtime worker; self-hosted PostgreSQL 17; day-% balance protection.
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

### Delta Neutral strategies (2026-12-18)

- Added a separate BTC/Gold same-day Delta Neutral workspace at `/delta-neutral`, with historical replay, paper and permission-gated live execution.
- Added 0.25 absolute delta entry, explicit observed premium fallback, 3× relative premium single-leg adjustment, fee-adjusted profit checks, and persistent unresolved IOC journals.
- Reused the existing strategy/cycle tables and real-time worker. No schema migration is required.

- Removed the three-day Delta Neutral historical replay restriction using bounded background jobs with progress and cancellation. Evening entries use the next daily expiry. Added cycle stop loss and profit target as percentages of the initial combined premium, evaluated against fee-adjusted cumulative cycle P&L.
