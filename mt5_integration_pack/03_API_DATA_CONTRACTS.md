# API and data contracts — proposed, reconcile with real repository

All paths and names below are proposals. Use actual existing job/saved API where safe; do not duplicate routes, response schemas or queue systems unnecessarily. Document any changes. APIs require existing authentication and object-level authorization; feature-off returns existing consistent unavailable response, hides UI. No trade mutation routes.

## 1. API proposal
| Method / path | Actor | Contract |
|---|---|---|
| GET `/api/backtests/mt5/status` | authorized researcher | feature status, dataset availability, last import timestamp, connector status `unknown` unless fresh locally provided; never imply terminal connected |
| GET `/api/backtests/mt5/datasets` | authorized researcher | paginated authorized snapshots and quality summaries; no raw paths |
| GET `/api/backtests/mt5/datasets/{id}/coverage` | authorized researcher | supported symbols/timeframes, actual UTC intervals, missing/unknown vs known closure, metadata availability |
| GET `/api/backtests/mt5/templates` | authorized researcher | strategy IDs, versioned param constraints and supported execution modes |
| POST `/api/backtests/mt5/run` | authorized researcher | validate, snapshot pin, admission, idempotency; 202 with job ID (align actual conventions) |
| GET `/api/backtests/jobs/{job_id}` | authorized owner/operator per policy | reuse existing poll with MT5 authorization and asset discrimination |
| POST `/api/backtests/mt5/jobs/{job_id}/cancel` | owner/operator per policy | optional cooperative cancel, idempotent; only enable if actual job lifecycle supports it |
| GET `/api/backtests/mt5/runs/{id}/trades` | authorized reader | bounded cursor/page of trade rows; optional CSV export with spreadsheet formula injection protection |
| existing `/api/backtests/saved` GET/open/delete and existing save mechanism | authorized readers/owners | reuse where safe; source discriminator, 25 MB guard, correct ownership; if existing library is globally shared and cannot enforce per-asset visibility, add explicit MT5 scoped repository/API + integrated UI, not accidental sharing |

Imports in MVP through trusted local operator CLI, not arbitrary web uploads or direct agent control endpoints. Operator-only catalog mutations audited. No browser paths, raw SQL, credential fields. `401` unauthenticated, `403` unauthorized (or `404` for non-disclosure), `404` unknown, `409` stale/conflict, `413` too large, `422` invalid, `429` quota/capacity, `503` unavailable (match existing conventions). Error includes stable code, sanitized message, optional safe context. Example codes `MT5_DISABLED`, `DATASET_NOT_FOUND`, `HISTORY_INCOMPLETE`, `UNSUPPORTED_CALC_MODE`, `COSTS_REQUIRED`, `UNSUPPORTED_CURRENCY`, `INVALID_LOT`, `RESOURCE_LIMIT`, `IMPORT_CORRUPT`, `TERMINAL_UNAVAILABLE`. Never include credential, account number, internal filepath or traceback in browser errors.

## 2. Run request (illustrative, not trading recommendations)
```json
{
  "dataset_id": "<opaque-catalog-id>",
  "symbol": "<exact-symbol-from-catalog>",
  "timeframe": "M15",
  "start_utc": "2025-01-01T00:00:00Z",
  "end_utc_exclusive": "2025-02-01T00:00:00Z",
  "display_timezone": "Asia/Kolkata",
  "strategy": {"id": "ema_cross", "params": {"fast": 10, "slow": 30, "direction": "both"}},
  "initial_balance": "10000.00",
  "account_currency": "USD",
  "volume_lots": "0.01",
  "execution_model": "bar",
  "costs": {
    "spread_mode": "fixed_points",
    "spread_points": null,
    "slippage_points": null,
    "commission_per_lot_per_side_usd": null,
    "swap": {"mode": "explicit", "long_per_lot_usd": null, "short_per_lot_usd": null, "rollover_timezone": null, "rollover_time": null, "triple_day": null}
  },
  "margin": {"mode": "validated_linear_assumption", "leverage": null},
  "risk": {"stop_loss_points": null, "take_profit_points": null},
  "strict_coverage": true
}
```
Null cost/margin placeholders deliberately invalid for run unless a validated alternative mode makes that field unnecessary; UI must request confirmation of real values or explicit zero assumptions. No guessed costs. Define day boundaries and input conversion at UI/API; half-open UTC interval; explicit dates for timezone. Validate start < end, supported timeframe/symbol, finite bounded decimals, lot step, fast < slow, sufficient warmup, margin metadata/currency, allowed modes, cost requirements and coverage before admission. Unknown fields rejected if compatible with existing API style. Use idempotency key scoped to owner + canonical request hash; conflict on different config using same key. Revalidate pinned snapshot and limits in worker.

Job response illustration: `{ "job_id":"<opaque>", "asset":"mt5", "state":"queued", "progress":0 }`. State machine queued -> running -> succeeded/failed/cancelled; cancel requested separate flag; terminal transitions atomic, progress monotonic bounded, duplicate delivery must not publish twice. Record attempts, timestamps, bounded phase/error, owner, config hash; status after restart reconciles stale heartbeat, never invent successful result. Shared Celery backend results are not an authorization mechanism. Artifacts accessible only after successful commit. Use existing lifecycle if it satisfies these requirements; no blanket retry of deterministic invalid jobs.

## 3. Snapshot manifest v1 (illustrative shape)
```json
{
  "schema_version": 1,
  "dataset_id": "<uuid>",
  "source": "mt5",
  "broker": "XM",
  "server_alias": "<operator-approved-alias>",
  "exported_at_utc": "2026-12-18T00:00:00Z",
  "terminal_build": null,
  "library_version": null,
  "requested_interval": {"start_utc":"...", "end_utc_exclusive":"..."},
  "symbols": [{"symbol":"<exact>","spec_ref":"<internal-relative-file>","spec_sha256":"<hex>"}],
  "partitions": [{"kind":"bars","symbol":"<exact>","timeframe":"M15","relative_path":"<validated-relative-path>","rows":0,"bytes":0,"sha256":"<hex>","first_utc":null,"last_utc":null}],
  "quality": {"status":"partial", "unknown_gap_count":null,"known_closure_count":null,"warnings":[]}
}
```
Example values are placeholders, not valid published dataset. Canonicalize and hash manifest excluding self hash, validate partition digests and spec files. Owner/visibility set by trusted importer in catalog, never trust manifest to grant permissions. Version terminal/library and spec capture time; note current spec vs historical availability. No login ID, name, balances, credentials or account-specific position history. Store imported manifest hash and catalog record separately.

### Data fields
Bars: `time_utc` timestamp UTC (broker bar open), symbol, timeframe, `open/high/low/close` float64 (normalize price units for deterministic comparisons), `tick_volume` int64, `spread_points` int64, `real_volume` int64; preserve native source data and chart price basis. Unique `(dataset,symbol,timeframe,time_utc)`; conflicting duplicates fail. Validate finite prices, OHLC bounds, nonnegative volumes/spread, ordering and allowed timestamp boundaries. Exclude unclosed bars. Known closure vs missing unknown in coverage metadata, not fabricated rows.

Ticks (P1): timestamp millis UTC, `time_msc`, `source_seq`, symbol, bid/ask/last float64, volume, volume_real, flags; valid executable quote stream requires usable bid/ask, flag-aware carry-forward if explicitly modeled with staleness bound; reject crossed quotes and invalid values for replay, audit raw quality. No unique-by-time dedup. Do not derive fake bid/ask from last price.

Symbol spec: exact symbol, `digits`, `point`, `trade_tick_size`, `trade_contract_size`, `trade_calc_mode`, `chart_mode`, `currency_base/profit/margin`, `volume_min/max/step/limit`, tick value profit/loss (diagnostic), margin initial/maintenance and available mode flags, swap mode/long/short/triple day and capture time, session metadata if independently verified. Optional missing fields explicit; unsupported financial mode fails, no defaults from Delta. Record account currency assumption separately, no actual account balance. Historical conversion rates and changing contract specs out of MVP; document limitations.

## 4. Result envelope and saved run
```json
{
  "asset": "mt5",
  "run_id": "MT5-<opaque>",
  "schema_version": 1,
  "dataset_id": "<opaque>",
  "dataset_sha256": "<hex>",
  "engine_version": "<version-or-git-revision>",
  "config_sha256": "<hex>",
  "execution_model": "bar",
  "currency": "USD",
  "metrics": {"gross_pnl": null, "net_pnl": null, "return_pct": null, "max_drawdown_pct": null, "profit_factor": null, "sharpe": null, "win_rate_pct": null, "trade_count": 0},
  "cost_breakdown": {"commission": null, "swap_signed": null, "spread_estimate": null, "slippage_estimate": null},
  "quality": {"coverage_status":"<actual>","ambiguous_bars":0,"warnings":[]},
  "run_by": {"name":"<existing-author-attribution>","avatar_url":null}
}
```
Result example deliberately contains placeholders, not actual data. Add actual request/config, coverage window, equity series (bounded chart sample, exact trade ledger in artifact), monthly stats and per-trade reason. Store numeric money consistently with existing schema precision (Decimal financial core); JSON finite/null, document display rounding. Trade rows: trade ID, symbol, side, lots, signal/open/close UTC, entry/exit executed prices, gross, commission, signed swap, net, exit reason, execution model, data-quality flags. No options legs/expiry. For open positions, explicit state, no invented close. Equity and P&L reconcile with ledger; results compute on unsampled data. Saved runs use existing creator attribution and owner-delete, enforce authorization for every run/job/artifact and derived result; retain dataset pin and audit sharing changes. 25 MB limit for open/save preserved; oversized blobs rejected or stored as bounded separate artifacts (no bypass via compression); streaming/CSV access still capped. Database transactions ensure job state and result publication coherent, files temp + atomic rename, cleanup orphan artifacts. No destructive deletion of shared snapshot when deleting run.

## 5. Feature config (names proposed)
`MT5_ENABLED=false`; `MT5_DATA_DIR`; `MT5_MAX_CONCURRENT_JOBS=1`; `MT5_MAX_BARS=100000` initial benchmark cap; `MT5_MAX_TICKS` (P1, bounded); `MT5_MAX_JOB_SECONDS`; `MT5_MIN_FREE_DISK_BYTES`; `MT5_DUCKDB_MEMORY_LIMIT=1GB`; `MT5_DUCKDB_THREADS=1`; `MT5_EXPORT_RETENTION_HOURS`; `MT5_MAX_QUEUE_DEPTH`; optional `MT5_WORKSPACE_SHARING=false`. Define validated defaults and environment examples; separate Windows agent `MT5_TERMINAL_PATH`, expected identity local-only, `MT5_EXPORT_DIR`. No secret values in `.env.example`, no hardcoded user-specific filesystem paths. Existing flags unchanged. Adjust caps only after profiling.
