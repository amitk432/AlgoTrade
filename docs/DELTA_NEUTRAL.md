# Delta Neutral same-day options

The workspace is at `/delta-neutral`. Configure BTC or XAUT, entry time in IST, lots per leg, percentage or USD cycle stop loss, and a percentage profit target. Percentages use the initial combined CE and PE credit in USD (premium × lots × contract value); the cycle uses net P&L after fees and rolls. Set target to zero to disable it. A saved strategy starts paused. Activate paper mode to use current observed bid/ask quotes.

Entry occurs in the five-minute window after the configured time for the nearest daily expiry more than ten minutes away. Evening entries after the cutoff use the next daily expiry, including across midnight. BTC expires at 17:30 IST and XAUT at 21:30 IST. Both strikes are initially OTM, closest to absolute delta 0.25. If one side lacks reliable delta, match its premium to the known delta leg; when both lack Greeks, target a quarter of the combined near-ATM premium on each side. The fallback is an observed-price heuristic, not an asserted delta.

When the buyback premium ratio is at least 3, the cheaper leg must have positive net P&L after estimated fees. Close only that leg and replace it with the same option type, same expiry, matching the remaining leg's current absolute delta. A premium fallback is explicitly recorded if Greeks are unavailable. Rearm after the ratio drops below 3. Do not open new legs in the last ten minutes; attempt exit in the last minute (last five-minute candle for historical candles). A missing settlement quote leaves the cycle incomplete. Explicit settlement observations supplied in imported snapshots can close historical positions at intrinsic value.

Historical date replay accepts a date range of completed sessions. Longer than three days runs as a bounded, cancellable background job with progress. Gold dates before its first listed options expiry (23 July 2026) are reported as missing. BTC uses its existing local candle archive when available. Otherwise, bounded Delta public mark-candle requests use a 21-strike band around the entry spot. Gold uses the same public mark-candle path. Historical prices are observed closed candle prices, with bid and ask equal and no observed Greeks or slippage. Missing dates or incomplete exits are reported. Imported JSON is a chronological array of snapshots:
```json
[{"at":"2026-12-18T04:00:00Z","tickers":[{"symbol":"C-BTC-95000-181226","spot_price":93000,"contract_value":0.001,"quotes":{"best_bid":100,"best_ask":101},"greeks":{"delta":0.25}}]}]
```
Provide both call and put quotes and optionally a trusted `settlement_spot` at expiry. Replay limits 2,000 snapshots and 500 contracts per snapshot.

Live mode requires an existing Delta account with live permission, a typed confirmation when creating and another when activating. Orders are bounded-price IOC, with reduce-only buybacks. Before a new short or replacement the engine checks current positions, open orders, margin and live permission; the permission-aware Delta client rechecks permission for every mutation. Each order batch has a committed journal and unique client IDs. Ambiguous and partial fills pause the strategy and require exchange position review. Use Portfolio to inspect and manage exposure, then acknowledge flat once actual exchange positions and orders are verified. Actual fill prices are used when confirmed; commissions use existing estimated Delta fees. Uncertain cycles are excluded from realized strategy totals. The stop loss is an app-side attempt and cannot guarantee the maximum loss during gaps, downtime or execution failure. A short straddle/strangle can incur substantial losses; equal absolute delta is a local approximation, not a hedge guarantee.

No schema migration is needed. Reuse `algo_strategies`, `algo_trade_cycles` and the existing real-time worker. The ordinary strategy editor excludes this strategy type; global emergency stop continues to pause all strategies. Deploy API, frontend and realtime-worker together. Roll back to the prior image only after pausing and flattening all Delta Neutral live positions and reconciling pending orders. Retain cycle records. A prior worker version does not understand this strategy type.

Live broker execution has only been verified against mocked responses. Verify small paper cycles and actual exchange contract specifications before explicitly activating live mode.

## Deployment acceptance (18 December 2026)

Release `delta-neutral-20261218` runs on [HP](https://delta.amitkumartech.in/delta-neutral) and [Oracle](https://algotradedelta.duckdns.org/delta-neutral). Both servers return HTTP 200 for the public page and its JavaScript bundle. Backend, realtime worker, PostgreSQL and existing protection processes report healthy. The original MT5 research workers remain running, and existing MT5 account endpoint smoke passes. No strategy was activated or live order submitted during deployment.

- Backend suites: 222 passed, 2 PostgreSQL-specific skips in the local suite.
- Frontend tests: 13 passed; TypeScript/Vite build passed.
- Isolated Playwright regression: 12 passed across Delta Neutral, BTC/Gold, MT5, existing algo CRUD, portfolio, and protection. New browser test verifies Gold paper draft, historical JSON replay and responsive 360px layout.
- Both deployed APIs: synthetic BTC and XAUT replay each closed one session with one roll; fee-adjusted net results were USD 2.2282 and 2.3358 respectively for the specified synthetic quotes and 10 lots.
- HP actual observed candle replay, 17 December 2026, 09:30 IST, one lot: both BTC and XAUT returned one closed session, no incomplete sessions or missing dates, four adjustments each. Historical exercise uses the documented premium matching fallback, not observed Greeks.

For a normal source-based local development installation, rebuild `backend`, `frontend` and `realtime-worker` using the existing Compose configuration. On deployed servers append `-f deploy/delta-neutral.compose.yml` after the host-specific and MT5 Compose overlays to use this release. The prior image tags remain on both hosts. After verifying all Delta Neutral live cycles are flat and paused, recreate the three services using the prior Compose overrides without the Delta Neutral overlay. No schema downgrade or database restoration is required for this module.

Oracle actual observed candle replay matched HP for 17 December 2026: one closed session and four adjustments each for BTC and XAUT, with no missing dates or incomplete sessions. Measured request duration was approximately 25 seconds for BTC and 10 seconds for Gold on Oracle, versus 4 and 3 seconds on HP.

### Percentage risk and long-range replay update

Release `delta-neutral-risk-20261218` deployed to HP and Oracle and verified locally. Backend regression: 225 passed and 2 skipped. Updated browser test passed, including seven historical dates, 22:00 IST entry, percentage controls and imported quote replay. Local actual Gold candle replay with 22:00 IST entry on 16 December 2026 closed one cycle with three adjustments. Both deployed APIs confirmed the seven-date job and a 50% target from a synthetic initial credit of USD 200. Both public frontend bundles returned HTTP 200. Oracle recovered backend and realtime-worker health after startup. The previous release images remain available.
