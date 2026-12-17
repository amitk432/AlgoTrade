# Repository Operations & Archive Scripts

Scripts placed at the repository root operate on the Docker Compose stack, root `.env`, or the local `options-data/` DuckDB directory. Backend container CLIs live in [`backend/scripts/`](../backend/scripts/README.md).

## Infrastructure & Connectivity
| Script | Purpose | Usage |
|---|---|---|
| `setup.sh` | Generates missing `.env` secrets (`POSTGRES_PASSWORD`, `API_TOKEN`) and starts the local Docker Compose stack | `./scripts/setup.sh` |
| `migrate.sh` | Runs `alembic upgrade head` inside the `migrate` Docker container | `./scripts/migrate.sh` |
| `test_delta_api.py` | Verifies REST/WebSocket connectivity, tickers, options Greeks, historical candles, and `.env` credentials against Delta Exchange India | `python scripts/test_delta_api.py` |

## Offline BTC Options Archive Tooling (`options-data/`)
| Script | Purpose | Notes |
|---|---|---|
| `import_option_ticks.py` | Imports raw Delta Exchange option trade CSVs from `Options/` into `options-data/trades.duckdb` | Wraps `backend/app/services/tick_import.py` |
| `convert_deribit_daily.py` | Converts raw Deribit BTC option ticks into USD-priced daily-expiry archive `options-data/deribit_daily_usd.duckdb` (`2020-02-04` onward) | Filters special/post-expiry prints |
| `build_clean_archives.py` | Combines Delta option ticks and 1-minute candle archives into clean offline DuckDB files in `options-data/` | Run offline |
| `audit_options_data.py` | Runs completeness and integrity checks across offline BTC options archives and writes report metadata | Read-only audit |
| `combined_options.py` | Unified cross-venue DuckDB query interface across Delta ticks, Deribit ticks, and Delta 1-minute candles | Imported by unit tests |
| `candle_straddle_backtest.py` | Standalone CLI/helper for hybrid BTC ATM short-straddle backtest replay with 1-minute candle fallback | Imported by unit tests |
