# Gold (`XAUT` / `XAUTUSD`) Workspace Architecture

The Gold workspace separates **Gold (`XAUT`) Options Trading & Backtesting** from **Gold (`XAUTUSD`) Perpetual Futures Research**. Controlled by `GOLD_ENABLED` (default `true`; setting `false` returns HTTP `404` on `/api/gold/*`).

---

## 1. Gold Options (`XAUT`) — Backtesting, Paper & Live Execution
- **Contract specification:** `0.001` XAUT per contract (`DEFAULT_BTC_OPTION_CONTRACT_VALUE`), `$10` strike increments (`XAUT_STRIKE_STEP`), daily settlement at **21:30 IST** (`GOLD_SETTLEMENT_UTC`), option history beginning `2026-07-23`.
- **Backtesting (`/backtesting?asset=gold-options` or `/gold/backtest` -> `/backtesting?asset=gold-options`):**
  - Endpoints: `GET /api/gold/options/straddle-dates`, `GET /api/gold/options/chain`, `POST /api/gold/options/straddle-backtest`, `GET /api/gold/options/{backtest_id}/timeline/{day}`.
  - Engine (`backend/app/backtesting/gold_options_straddle.py`, orchestration in `app/services/gold_options_runs.py`): defaults to `1,000` lots/leg, `$1,000` starting capital, `22:00 -> 09:00 (+1d)` IST, `% Entry` SL/TP (`50%`/`50%`), breakeven & trailing SL (`20%` TP activation), and `disable_tp_on_trailing` toggle.
  - Shared persistence: saved into `backtests` (`symbol="XAUT"`) with gzipped per-day `backtest_timelines` on micro VMs or multi-month runs (`> 30` days), visible across workspace users with `run_by` creator attribution and owner-only deletion.
- **Live & Paper Algo Execution (`/algo-trade?asset=gold`):**
  - Managed via the unified Algo Engine (`backend/app/services/algo_engine.py`, `/api/algos/*`) in **Paper** or **Live** mode, sharing the BTC safety pipeline (IOC entry price band `ENTRY_PRICE_BAND_PCT`, thinner-book-first leg execution, reduce-only unwind on single-leg fill, 2-min pre-entry balance check, one attempt per day).
  - **Margin Mode Restriction:** Delta Exchange India does not allow Portfolio Margin on Gold options. Gold algos default to **Cross**, disallow **Portfolio** in UI & API (`PUT/POST /api/algos`), and migration `029` converted pre-existing Gold algos from `portfolio` to `cross`.

---

## 2. Gold Perpetual Futures (`XAUTUSD`) — Research-Only Backtester
- **Scope:** Strictly deterministic historical candle simulation (`backend/app/gold/engine.py`, `gold/bars.py`, `gold/strategy.py`, `gold/metrics.py`). **There is no live or paper futures order submission path.**
- **Endpoints:** `GET /api/gold/templates`, `GET /api/gold/backtest/dates`, `POST /api/gold/backtest`, `GET /api/gold/backtests`, `GET /api/gold/backtests/{backtest_id}`, `DELETE /api/gold/backtests/{backtest_id}`.
- **Templates & Execution Model:** Supports built-in strategy templates (`strategy.py`), `1m`–`1d` signal timeframes, spread, slippage, taker fees + `18%` GST, estimated funding, sizing (`risk_pct`, `notional_pct`, `fixed_contracts`), ATR/pct/USD stops, trailing/breakeven, and `100,000` signal-bar cap in `LOW_MEMORY_MODE`.
- **File-Backed Persistence:** Runs saved as `GOLD-<HEX>` JSON + `.meta` summary files under `settings.gold_data_dir / "backtests"` (`owner` subfolder), readable by workspace users and deletable by the owner.

---

## 3. Public Data Ingestion & Forward Tick Recording (`backend/scripts/`)
- **`python -m scripts.gold_data spec|plan|sync|snapshot|audit --symbol XAUTUSD`:** Pulls public historical `trade`, `mark`, `funding`, and `index` 1m candles from listing (`2026-04-17` onward), packs immutable SHA-checksummed snapshots under `GOLD_DATA_DIR`, and audits per-day coverage with `no_trades` vs `unknown` gap classification (`backend/app/gold/quality.py`).
- **`python -m scripts.gold_external_data`:** Optional CLI ingesting Dukascopy (`XAUUSD`), Bitfinex (`tXAUT:USD`), MT5, or external ZSTD Parquet partitions under `GOLD_DATA_DIR`.
- **`python -m scripts.gold_recorder --symbol XAUTUSD`:** Opt-in `gold-recorder` Docker service streaming live public WebSocket feeds (`all_trades`, `l1_orderbook`, `mark_price`, `funding_rate`, `v2/ticker`) to append-only hourly `.jsonl` files (no historical tick backfill because Delta publishes none).
