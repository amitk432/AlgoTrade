# Data Integrity & Exchange Parity Report — Delta Research

**Audit Date:** 2026-11-30  
**Source Metadata:** `options-data/completeness_report.json` (generated `2026-11-28T08:52:55Z`)

---

## 1. Historical DuckDB Archive Counts (Verified)

| Archive | File | Size | Record Count | Instruments / Contracts | Date Range (UTC) | Integrity Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Delta Option Ticks** | `options-data/trades.duckdb` | `1,007.26 MB` | `64,818,827` ticks | `86,319` contracts (`955` expiries) | `2024-04-01` to `2026-11-28` | `0` invalid rows; `869` complete 96-bucket days, `62` partial days, `41` missing days (bridged by 1m candles). |
| **Delta 1m Candles** | `options-data/delta_candles_1m.duckdb` | `780.51 MB` | `33,664,092` total bars (`1,549,379` `.DEXBTUSD` index + `13,728,307` option trade + `18,386,406` option mark) | `13,431` option symbols (`289` pre-archive/gap expiries) | `2023-12-18` to `2026-11-28` | Strictly causal fallback (`open` at minute boundary or closed bar `<= t`, preferring `trade` over `mark`). |
| **Deribit Option Ticks** | `options-data/deribit.duckdb` | `614.01 MB` | `25,172,584` unique ticks | `96,849` contracts | `2016-11-29` to `2026-11-28` | `0` duplicate `trade_id`s. |
| **Combined Totals** | All 3 DuckDBs (`READ_ONLY`) | `2,401.78 MB` | `89,991,411` option ticks + `33,664,092` 1m bars | Cross-venue BTC options | `2016-11-29` to `2026-11-28` | Dynamically exposed via `/api/backtests/completeness`. |

---

## 2. Delta Exchange India Live Calculation Parity

### Option Unrealized P&L (UPNL)
- **Exchange Behavior Verified:** Delta Exchange India's `/v2/positions/margined` endpoint returns stale/rounded `unrealized_pnl` values for options, while its live UI computes position UPNL using the **realizable exit quote**:
  - **Long Option (`size > 0`):** `exit_price = best_bid` (fallback to `mark_price` if `best_bid <= 0`).
  - **Short Option (`size < 0`):** `exit_price = best_ask` (fallback to `mark_price` if `best_ask <= 0`).
  - **Formula:** `(exit_price - entry_price) * size * contract_value` (with `contract_value = 0.001` BTC/contract).
- **Verified Live Snapshot Comparison:**
  - `C-BTC-61000-301126` (`long 5000`, `entry=2.0196`, `best_bid=0.1`): App `-9.598 USD` vs Delta UI `-9.59 USD` (< 0.1% variance).
  - `P-BTC-56400-301126` (`long 5000`, `entry=0.60154`, `best_bid=0.1`): App `-2.5077 USD` vs Delta UI `-2.50 USD` (< 0.35% variance).

### Stop-Loss vs Take-Profit Order Classification
- Delta Exchange `take_profit_order` orders populate `stop_price` as their trigger price. `active_trades` now forwards `stop_order_type`, and the UI excludes `stop_order_type === "take_profit_order"` from Stop Loss detection.
- Combined approximate SL/TP USD targets sum per-position `(pts * position.abs_size * 0.001)` instead of multiplying the combined premium by `positions[0].abs_size`.

### Portfolio Margin Mode
- Under Delta Exchange **Portfolio Margin** mode, `/v2/positions/margined` returns `margin: "0"` per individual leg because margin is offset at the portfolio level. The UI displays `$0.00` per leg without fabricating per-leg margin estimates.
