# Backend Runtime & Data CLIs (`scripts.*`)

These Python modules are invoked from `backend/` (or `/srv` inside Docker containers) via `python -m scripts.<module>`, with full access to `app.*` settings, models, and services. Repo-root setup and DuckDB archive builders live in [`scripts/`](../../scripts/README.md).

## Runtime, Data Sync & Recording
| Module | Purpose | Example |
|---|---|---|
| `gold_data.py` | Discovers XAUTUSD contract spec, plans/syncs public 1-minute candles (`trade`, `mark`, `funding`, `index`), writes checksummed snapshots, and audits per-day coverage under `GOLD_DATA_DIR` | `python -m scripts.gold_data spec --symbol XAUTUSD` |
| `gold_recorder.py` | Long-running public Delta WebSocket recorder (`gold-recorder` Compose profile) storing forward-only JSONL ticks for `XAUTUSD` | `python -m scripts.gold_recorder --symbol XAUTUSD` |
| `gold_external_data.py` | Ingests external Gold historical datasets (Dukascopy, Bitfinex, MT5) into ZSTD Parquet partitions & manifests under `GOLD_DATA_DIR` | `python -m scripts.gold_external_data dukascopy --from 2023-01-01 --to 2026-12-06 --timeframe m1` |
| `download_delta_recent_ticks.py` | Downloads recent public BTC option trades as a separate snapshot outside the historical archive | `python -m scripts.download_delta_recent_ticks` |
| `build_unified_archive.py` | Consolidates `deribit_daily_usd.duckdb`, `trades.duckdb`, and `delta_candles_1m.duckdb` atomically into `options-data/btc_archive.duckdb` | Read-only source attach |

## Backtest Research & Utilities
| Module | Purpose | Notes |
|---|---|---|
| `straddle_backtest.py` | Standalone CLI replaying BTC ATM short straddles over an inclusive range of IST entry dates | Used by tests & offline runs |
| `sweep_straddle.py` | Minute-grid entry/exit parameter sweep engine over option ticks | Imported by `app.workers.backtest_tasks` & `app.services.tick_preflight` |
| `deribit_straddle.py` | Imports Deribit BTC option data and replays short straddles in BTC terms | Tested by `tests/unit/test_deribit_straddle.py` |
| `seed_local_demo.py` | Creates or resets a local verified test user in a local SQLite database only (refuses Postgres URLs) | Safe local UI seeding |
| `send_sample_emails.py` | Sends one sample of every email template (OTPs, alerts, digest) using synthetic data through `app.services.mailer` | Manual SMTP template check |
