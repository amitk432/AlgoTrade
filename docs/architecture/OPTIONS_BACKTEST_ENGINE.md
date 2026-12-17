# Options Backtest Engine & Archive Architecture

## 1. Offline BTC DuckDB Archives (`options-data/`)
Attached in **`READ_ONLY`** mode with container-safe memory/thread limits (`app/core/analytics.py`: `DUCKDB_MEMORY_LIMIT`, `DUCKDB_THREADS`, isolated `/tmp/duckdb-<pid>` spill dir):

| Archive | Contents | Coverage & Volume |
|---|---|---|
| `trades.duckdb` | Delta Exchange India BTC option trade ticks & materialized `archive_buckets` | `64,818,827` ticks, `86,319` contracts (`2024-04-01` -> `2026-11-28`, `0` invalid rows) |
| `delta_candles_1m.duckdb` | `.DEXBTUSD` 1m index closes + option trade & mark 1m OHLCV bars | `1,549,379` index bars (`2023-12-18` -> `2026-11-28`) + `32,114,713` option bars (`13,431` symbols) |
| `deribit.duckdb` / `deribit_daily_usd.duckdb` | Deribit inverse BTC option ticks (`price_btc * index_price` converted for unified replay) | `25,172,584` unique ticks (`2016-11-29` -> `2026-11-28`; daily ATM straddle range starts `2020-02-04`) |

Live PostgreSQL cache `live_option_candles_1m` can also supplement recent sessions after offline archives end.

---

## 2. Hybrid Tick + 1m Causal Replay (`app/backtesting/btc_straddle.py`, `app/strategies/btc_atm_straddle.py`)
1. **ATM Strike Selection:** Uses `.DEXBTUSD` 1-minute index closes (`spot_at`), falling back to put-call-parity median if index bars are missing for a timestamp.
2. **Tick + Causal Candle Bridging:** Replays on real trade ticks first and seamlessly bridges pre-archive expiries, missing 15m buckets, or silent legs (`>= 2 min` lull) using strictly causal 1-minute option candles (`open` at minute boundary or closed bar `<= t`, preferring `trade` over `mark`). Every simulated session carries `data_source`: `ticks`, `hybrid`, or `candles_1m`.
3. **Rule Validation (`StraddleHours.validate_hours`):** Enforces `17:30 IST` BTC expiry (`21:30 IST` Gold expiry). Overnight exits (`exit_time <= expiry`) are permitted only when `entry_time >= expiry`; reverse intraday windows return HTTP `422`.

---

## 3. Fill Realism, Stops & Fee Schedule (`app/services/finance_math.py`)
- **Delta India Option Fees:** `option_fee_per_btc(spot, premium, rate)` applies `1 bp` (`0.0001`) of underlying notional capped at **`3.5%` of option premium**, plus **`18%` GST** (`GST_ON_FEES = 0.18`). When `spot <= 0` (unknown), the engine charges the full `3.5%` premium cap conservatively. Live algos respect each contract's live `taker_commission_rate` when returned by Delta.
- **Observed-Premium Exit Fills (No Look-Ahead / Idealized Fills):**
  - Stop loss, breakeven lock, and trailing SL exits book at the **observed combined premium** at trigger time (capturing gap-through risk), rather than the ideal threshold price.
  - Take profit exits fill at the configured TP target.
  - Peak P&L tracking starts from the first observed quote (`0` activation threshold never arms a phantom floor on a losing trade).
- **SL / TP / Trailing Unit Modes:** Supports `% of Entry` (default), `Points`, and `USD` (`50%` SL/TP default); breakeven buffer adds estimated fees + USD buffer; `disable_tp_on_trailing` lets runners ride once trailing SL arms.
- **Rebalancing:** Optional `3x` premium imbalance check shifts untested/underweight legs cleanly.

---

## 4. Saved Run Sharing, Size Limits & Daily Timelines
- **Shared Visibility & Attribution:** Saved backtests (`MAN-*`, `AUTO-*`, `XAU-*`) are visible to workspace users with creator metadata (`run_by`: user `name` and `avatar_url`). Only the owner (`backtest_repository.is_owner`) can delete a saved run (`DELETE /api/backtests/saved/{id}`).
- **25 MB Size Guard (`MAX_OPEN_RESULT_BYTES`):** Saves over `25 MB` are skipped safely and opens exceeding `25 MB` return **HTTP `413`** rather than OOM-crashing low-memory containers.
- **Compressed Daily Timelines (`backtest_timelines`):** Long Gold options runs (`> 30` days, or all runs in `LOW_MEMORY_MODE`) persist per-day gzipped 3-minute bars in PostgreSQL so Trade Process pop-ups load one day on demand (`GET /api/gold/options/{id}/timeline/{day}`).
