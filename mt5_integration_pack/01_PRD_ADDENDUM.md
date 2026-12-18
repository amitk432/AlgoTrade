# PRD addendum — XM / MetaTrader 5 research

**Proposed version:** 2.1 addendum | **Date:** 2026-12-18 | **Product:** Delta Research

## 1. Objective and scope
Enable historical Python backtesting on permitted XM MT5 market data inside the existing `/backtesting` workspace. Reuse the product’s navigation, Warm Glass, auth, Celery research infrastructure and compatible analytics. The existing Delta BTC Options, Gold Options, Gold Futures, paper/live algos, portfolio and protection remain behaviorally unchanged. XM gold CFDs (often XAUUSD or broker-specific alias) are NOT Delta XAUT options or XAUTUSD perpetuals. Never apply Delta lot units, fee caps, GST, funding, expiry or margin defaults to MT5.

## 2. Users and permissions
- Workspace operator: configure local data acquisition, validate terminal identity, approve imports, set resource limits and dataset visibility subject to data rights.
- Authenticated researcher: list authorized datasets, configure a simulated strategy, queue jobs, see progress, inspect results and export/save authorized runs. No terminal credential entry, data ingestion or live actions for ordinary users.
- Reuse existing authentication and ownership semantics. MT5 raw data and derived runs default to owner/operator-authorized access; explicit workspace sharing only where approved. The shared runs UI may show authorized MT5 runs with `run_by`; owner-only deletion, existing operator authority audited. Existing Delta shared-read behavior does not change. Never infer authorization from an asset query parameter.

## 3. User journey
1. Open existing Backtesting > XM / MT5 (`/backtesting?asset=mt5`). Feature flag disabled by default until configuration validated.
2. Data panel shows imported snapshot(s), source/server alias, actual symbol, quote/profit currency, timeframes, last successful sync, coverage and quality warnings. Distinguish terminal status from dataset availability; offline snapshots work without terminal connectivity.
3. Operator uses local CLI to discover symbols, export metadata and download history using MT5. Imports become visible only after validation/atomic publication.
4. Researcher selects dataset ID, exact symbol, timeframe, date range/timezone, strategy and parameters, virtual capital, lot size, spread, commission, slippage and swap assumptions. Validate compatibility and available coverage before queueing. No invented fee defaults.
5. Run asynchronously; display queued/running/succeeded/failed/cancelled states, phase/progress, cancellation if supported by cooperative job implementation, errors with remediation.
6. Inspect equity curve, returns, drawdown, trade log, entry/exit reason and costs, coverage and assumptions. Save, reopen, delete and export with existing guards. AI Advisor (phase 2) gets bounded sanitized results only.

## 4. Functional requirements
| ID | Requirement | Priority | Acceptance |
|---|---|---|---|
| FR-11.1 | Native Windows connector + diagnostic CLI | P0 | Verifies intended terminal/server/account, handles unavailable terminal and MT4, logs no secrets, exports exact broker symbols; mockable on Linux |
| FR-11.2 | Offline snapshot import, validation and catalog | P0 | UTC, closed bars, immutable manifests and hashes, quality flags, partial coverage not misrepresented; repeat import idempotent |
| FR-11.3 | Fourth Backtesting asset tab | P0 | Deep link and navigation work; existing tabs/redirects unchanged; explicit MT5 branding |
| FR-11.4 | Strategy configuration | P0 | EMA crossover + buy-and-hold reference, parameter validation, fixed lots, one position, allowed symbols/currencies/calculation modes |
| FR-11.5 | Candle simulation | P0 | Causal next-open fills, long/short, bid/ask assumptions, SL/TP, gaps, deterministic ambiguous intrabar policy, session/coverage validation |
| FR-11.6 | Cost and margin modeling | P0 | Explicit spread points, per-side commission, slippage, swap/rollover and margin policy; unsupported modes rejected, approximations disclosed |
| FR-11.7 | Queued research jobs | P0 | Existing Celery/Redis-compatible lifecycle, no blocking HTTP, ownership, bounded memory/time, idempotency, restart/failure behavior |
| FR-11.8 | Shared-compatible analytics & persistence | P0 | Authorized MT5 runs carry `MT5-*` display ID, `run_by`, dataset hash, config/version/cost provenance; 25 MB guard maintained; native MT5 trades not fabricated into options legs |
| FR-11.9 | Read-only isolation | P0 | No `order_send`, order edit/cancel/close routes or MT5 live-algo handoff; Linux imports not dependent on MT5 wheel; no Delta side effects |
| FR-11.10 | Real tick replay | P1 | Genuine bid/ask ticks, stable same-ms ordering, bounded chunking, no silent fallback, report coverage |
| FR-11.11 | Automatic sync + AI Advisor | P1 | Authenticated operator-only local sync control if adopted; sanitized module-aware advisor; no raw credentials/data transmission |
| FR-11.12 | Sweeps, walk-forward, EA parity validation | P2 | Bounded asynchronous searches and out-of-sample reports; separate equivalent MQL5 EA verification if requested |

## 5. Research configuration and result semantics
MVP supported timeframes M1/M5/M15/M30/H1/H4/D1 where coverage exists. XAUUSD is the first illustrative instrument, exact broker symbol discovered; other supported linear FX/CFD symbols only when P&L, margin, currency and lot semantics are validated. Use USD virtual capital/profit currency first; other currency pairs require causal historical conversion or fail clearly. No implied available XM instruments. 3-year history target; date input interpreted in selected timezone (Asia/Kolkata default), stored in UTC with half-open intervals. Closed bars only. Starting virtual balance independent of broker balance. No pyramiding, hedged positions, arbitrary executable strategy upload or external API calls by strategies.

Metrics: realized gross/net P&L, costs by component, equity and drawdown, return %, win rate, profit factor, trade count, monthly returns, Sharpe with stated daily-return convention and null when undefined; explicit unrealized vs realized equity policy. Costs shown in account currency, lot and price units not Delta option quantities. Balance masking applies to MT5 results. Report dataset ID/hash, actual date span, missing intervals, modeled vs observed costs, replay mode, code/config versions and warnings.

## 6. Non-functional requirements
- Existing hardware is HP i7 / 16 GB; start 1 MT5 job, cap work and benchmark before increasing. Existing 1-second live algo and 150–250 ms protection loops must not regress under MT5 load; no shared critical worker process. Use lower priority/dedicated queue where feasible, otherwise isolate via current topology and enforce a single admission limit. Do not silently turn off low-memory protections globally.
- Avoid full tick dataset materialization and huge JSON; stream sorted partitions, paginate results and use existing 25 MB guard. Enforce disk, input, output, queue, timeout and retention limits.
- Reproducible same-snapshot results; fail closed on unsupported financial metadata, auth and data integrity. No silent network retry beyond bounded policy.
- Responsive 360–1920 px, existing theme, keyboard navigation, accessibility, consistent charts, query keys scoped by asset/dataset/owner.
- Secrets local only, no account login/balance dumps, no arbitrary file paths, no public bridge, validated data rights, no new trade mutation capability. AI summaries opt-in according to existing policy and never include secrets.

## 7. Release acceptance
P0 complete when fixture-based end-to-end run works in the current application even without MT5, a permitted Windows smoke import is separately recorded or explicitly blocked, financial goldens and causal tests pass, existing regression suites pass, auth and size guard tests pass, and local resource measurements show acceptable impact on existing workers. Document any skipped test, unsupported mode, unverified broker or hardware assumption. A missing XM account or unavailable history blocks actual broker verification, not offline feature development.

## 8. Not in scope
Live XM order execution, deposits/withdrawals, changing XM account leverage, trading bot deployment, replacing Delta modules, new standalone web application, direct Linux MT5 wheel installation, automatic cloud migration, tick fabrication, guaranteed historical coverage or trading performance.
