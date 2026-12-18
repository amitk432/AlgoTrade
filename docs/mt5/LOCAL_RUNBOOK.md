# XM / MT5 local research runbook

## Architecture and status

The fourth Backtesting tab at `/backtesting?asset=mt5` uses the existing FastAPI API, React/TypeScript Warm Glass workspace, Celery with a dedicated `mt5` queue, Redis job admission/status and the existing PostgreSQL `backtests` table. `mode=mt5` records are private, and all shared Delta queries explicitly exclude them. No Alembic migration is needed (existing head 032). Market data lives in immutable Parquet directories with pinned manifest/partition hashes. The native Windows collector is optional for offline replay. Workstation testing was on macOS ARM64; the HP i7/16 GB deployment and actual XM account require separate verification.

## 1. Synthetic fixture setup (safe first run)

From the repository on the local laptop or WSL2, using the project's existing Python environment:

```bash
cd backend
python -m scripts.mt5_import ../mt5-exports/synthetic ../mt5-data --fixture
cd ..
```

Use an unused export folder name for each new fixture. The default owner is the headless operator token. For an authenticated individual researcher, append `--owner <existing-local-user-id>` to the import command. The trusted operator must identify the correct local user before import. The source data is synthetic, contains 96 M15 bars, and uses artificial contract values. Importing the same export to the same owner is idempotent. When using a Linux container, ensure its existing non-root service user can read the catalog directory. Keep the files private on the host.

### Existing Docker Compose installation

Set `MT5_ENABLED=true` and `MT5_HOST_DATA_DIR` to the absolute directory containing the imported catalog in the local `.env` or shell. `MT5_MAX_BARS=100000` is the initial cap. Use the same compose project and existing local database configuration. Check that your database is local and the required services are healthy before restarting the API.

For standard local Compose, append the opt-in override:

```bash
docker compose -f docker-compose.yml -f deploy/mt5.compose.yml --profile mt5 config --services
docker compose -f docker-compose.yml -f deploy/mt5.compose.yml --profile mt5 up -d --build --no-deps backend frontend mt5-worker
```

For the HP WSL2 installation, preserve the existing `delta-research` project, HP image build/tag workflow and override. Append `-f deploy/mt5.compose.yml --profile mt5` to the existing Compose invocation. Build the updated `algotrade-backend:hp-local` image through the established local process before recreating backend, frontend and the dedicated MT5 worker. The API and worker mount the catalog read-only. The MT5 process has one worker slot, 768 MiB container memory, 0.75 CPU, low CPU shares, a 300-second hard limit and a 280-second soft limit. Existing realtime/protection/portfolio processes remain isolated. Docker syntax, actual host limits and worker heartbeats must be validated on the HP system before release.

For a standalone Linux/WSL API set `MT5_ENABLED=true`, `MT5_DATA_DIR` to the absolute catalog and run the normal application and existing services. Start the MT5 worker separately from `backend/` with the same local settings:

```bash
celery -A app.workers.worker:worker worker -Q mt5 --concurrency=1 --prefetch-multiplier=1 --max-tasks-per-child=5
```

Do not start this Celery process natively on Windows. Use the existing WSL2/Linux runtime.

Sign in as the selected dataset owner, open `http://localhost:8080/backtesting?asset=mt5`, choose the synthetic snapshot and Buy and hold. For an illustrative synthetic replay enter USD 1,000, 0.10 lots, fixed spread 2 points, slippage 1 point, commission 2 USD/lot/side, both swaps 0, UTC rollover at 00:00, Wednesday triple day, leverage 10 and margin rate 1. These values describe the fixture only. Leave continuous coverage enabled. The job should transition from queued to running to succeeded, automatically saving an `MT5-*` run. Open it from Saved MT5 runs and export the trade CSV.

## 2. Native Windows connector for permitted XM data

Use the official XM MT5 desktop terminal signed into the intended MT5 account on the HP Windows host. Confirm that the account permits accessing and storing history. Set automated trading to disabled through the terminal if appropriate. The collector has no order operations and never connects to Delta.

On Windows PowerShell from the repository root, after verifying the official Windows x64 package and approved Python version:

```powershell
py -3.12 -m venv tools/mt5_agent/.venv
tools/mt5_agent/.venv/Scripts/python.exe -m pip install -r tools/mt5_agent/requirements.txt
$env:MT5_EXPECTED_LOGIN = Read-Host 'Expected MT5 account number (local only)'
$env:MT5_EXPECTED_SERVER = Read-Host 'Expected MT5 server (local only)'
tools/mt5_agent/.venv/Scripts/python.exe tools/mt5_agent/collect.py doctor
tools/mt5_agent/.venv/Scripts/python.exe tools/mt5_agent/collect.py symbols
```

If needed add `--terminal 'C:\path\to\terminal64.exe'` to commands. A successful doctor confirms the terminal is connected and both identity values match. It prints neither value. Use the exact returned symbol alias when exporting. Current spec inspection:

```powershell
tools/mt5_agent/.venv/Scripts/python.exe tools/mt5_agent/collect.py export-spec --symbol '<exact symbol>'
```

Set the terminal's Max bars in chart high enough for the requested history. Export a small closed M15 window first, selecting actual historical bounds appropriate to broker sessions. Example command structure:

```powershell
tools/mt5_agent/.venv/Scripts/python.exe tools/mt5_agent/collect.py export-bars --symbol '<exact symbol>' --timeframe M15 --start '2025-01-06T00:00:00Z' --end '2025-01-07T00:00:00Z' --output 'C:/DeltaResearch/mt5-exports/sample-1' --server-alias 'XM'
Remove-Item Env:MT5_EXPECTED_LOGIN, Env:MT5_EXPECTED_SERVER
```

The collector uses UTC aware requests in seven-day chunks and filters the inclusive terminal end to a half-open interval. The published export contains no account login, password or balance. Current contract properties and capture timestamp travel with data. It rejects failed or empty exports. The importer validates the whole snapshot and reports unknown gaps (including unverified weekend/session closures). For replay, choose continuous coverage first or explicitly allow partial history. Up to three years of history is a target, subject to the broker's terminal history and storage. Supported candle timeframes are M1, M5, M15, M30, H1, H4 and D1; higher-timeframe timestamp and session alignment require broker verification.

From WSL or a native offline backend environment, import the exported directory using its actual mounted path, for example:

```bash
cd backend
python -m scripts.mt5_import /mnt/c/DeltaResearch/mt5-exports/sample-1 ../mt5-data --owner <existing-local-user-id>
```

Omit `--owner` only when intentionally using the headless operator identity. Compare a small sample of exported bars against the terminal and validate symbol calculation mode, USD profit/margin currencies, point, tick size, lot limits, margin rate, commission and swap separately. Historical contract changes and historical cost inputs are unavailable unless independently supplied. The engine supports bid-chart USD CFD/leveraged CFD; other modes fail validation. For plain CFD enter leverage 1, for leveraged CFD specify an assumed leverage and margin rate. The separate official package installation and XM connectivity are unverified in this development session.

## 3. API contract and finance

All endpoints under `/api/backtests/mt5` require existing bearer authentication. `GET /status` returns the flag and connector status `unknown`. Enabled endpoints: `GET /datasets`, `/datasets/{uuid}/coverage`, `/templates`, `POST /run` (202), `GET /jobs/{uuid}`, `GET /runs`, `GET /runs/{code}`, `GET /runs/{code}/trades?offset=0&limit=100`, `DELETE /runs/{code}`. Job state is `queued`, `running`, `succeeded` or `failed`, with coarse progress; cancellation is deferred. Status resolves the owner-scoped saved record after successful DB commit. The optional `Idempotency-Key` header is owner/request scoped, retained for 24 hours. Queue busy returns 429, disabled or unavailable returns 503; unsupported inputs or incomplete strict coverage return 422. Owner mismatch produces 404. JSON run configuration uses epoch UTC `start` and exclusive `end`, UUID `dataset_id`, `display_timezone` (`Asia/Kolkata` / `UTC`), `strategy` (`hold` / `ema_cross`), `fast`, `slow`, `direction`, `balance`, `lots`, `spread_mode`, `spread`, `slippage`, `commission`, `swap_long`, `swap_short`, `rollover_timezone`, `rollover_time`, `triple_day` (Monday=0), `leverage`, `margin_rate`, optional `stop`/`target` in points, and `strict`. Numeric cost fields are explicit decimal strings or numbers.

The engine uses causal signal-close EMA crossover, next-open execution, one position, fixed volume, long ask/bid and short bid/ask, fixed or prior-bar spread, adverse slippage, per-side commission and signed weekday swap with triple-day assumption. Gap stops use the executable open, simultaneous intrabar triggers use stop first, target gaps use the target. Equity marks use executable exit-side quotes. Intrabar timestamps identify the approximate bar. Liquidation at the last eligible close is explicit; margin checks are entry-only. A CFD uses price × contract size × lots × margin rate; leveraged CFD divides by leverage. Spread and slippage are embedded in executed-price gross and not charged twice. Daily Sharpe uses observed UTC daily close equity and 252 annualization; undefined values are null. Monthly returns use last observed equity. [MetaQuotes symbol calculations](https://www.mql5.com/en/docs/constants/environment_state/marketinfoconstants).

## 4. Rollback

Disable `MT5_ENABLED` and recreate only the backend with the original local configuration, retaining the code's saved-run privacy filters. Let active MT5 work finish before stopping `mt5-worker`. Stop the native collector separately; leave all Delta loops running. Preserve catalog and DB backups. There is no schema migration to undo. Earlier binaries predate the MT5-private storage discriminator and may expose MT5 rows through shared saved endpoints. Before reverting to such a version, the operator must securely archive and remove/segregate MT5 rows in a backed-up disposable validation and approved local maintenance process, or retain the privacy fix. Do not delete catalog snapshots or reset the DB merely to disable the module.

## 5. Operational checkpoints

One admitted job, queue expiry 240 seconds, lock 600 seconds, job result metadata TTL 24 hours. The import validates schema/order/OHLC/volume/hash with at most 2 million bars, 256 MiB per file, and 512 MiB or 20% free disk minimum, whichever is stricter. API and worker query the pinned immutable Parquet with DuckDB 256 MiB/one thread; initial job cap 100k rows, saved result cap 25 MiB. Worker results remain in the existing PostgreSQL table, and Redis status may expire. Redis eviction/restart and full worker loss need HP staging tests. Monitor baseline vs under load CPU/RSS, disk, queue wait, protection and realtime heartbeats, and keep research disabled until release checks pass.

## 6. Server-specific release overlays

The 2026-12-18 deployment uses versioned backend/frontend images tagged `mt5-20261218`, with the previous images retained under `pre-mt5-20261218`. Existing deployment project names, database settings, archive volumes and trading-process images are preserved. The HP deployment uses `deploy/hp/docker-compose.mt5.yml` after the existing HP override. It mounts `/srv/data/delta/mt5-data` read-only and runs the dedicated MT5 queue with the 100,000-bar cap. Oracle's 1 GB host uses `deploy/oci/docker-compose.mt5.yml` after the OCI micro override, routes the MT5 queue through the existing isolated research worker and caps jobs at 25,000 bars with DuckDB 64 MB memory. The micro worker's solo pool does not enforce Celery prefork hard time limits, so the conservative row cap is especially important there. Keep the server-specific opt-in override in future Compose invocations when maintaining the enabled feature. Existing realtime, protection and portfolio-scheduler services do not need recreation for this feature.
