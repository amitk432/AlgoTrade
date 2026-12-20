# Production boundaries and releases

| Responsibility | Oracle · algo.amitkumartech.in | HP · backtest.amitkumartech.in |
| --- | --- | --- |
| Manifest | apps/algo-trading/docker-compose.oci.yml | apps/backtesting/docker-compose.hp.yml |
| UI mode | algo | backtesting |
| Routes | Terminal, Algos, Portfolio, Risk, Settings | Backtest, Delta Neutral, Settings |
| Delta Neutral | Paper and permission-gated execution | Historical candles and quote replay |
| MT5 | Broker login and pairing in Settings, market data and EMA strategies in Algos → MT5 | Offline candles, immutable datasets, saved simulations |
| Storage | Local Postgres for strategies, cycles, execution, portfolio and private credentials | Local Postgres for saved runs and timelines, options archive, Gold, exports and MT5 snapshots |
| Workers | Protection, realtime, portfolio scheduler | Celery, isolated MT5 replay, Gold recorder, Redis |
| AI | Page-specific analysis | Ranked replay candidates, plus Settings and Health diagnostics |

The two databases share Alembic lineage. Empty compatibility tables may remain. Never copy a production database wholesale between hosts. Back up before migrations. Preserve user ownership, verify counts, and archive divergent historical records separately. Never replay orders or restore an old active flag to reconcile history. Each origin owns its own sessions and AI configuration. Public ticker and option previews share the read-only market router. Research rejects exchange mutations even when given a live permission loader.

## Existing installations

Use a clean checkout of the intended commit with Node 24, Git, SSH and pinned host keys. The root .env stays on each host. Docker Compose uses the existing project, database and network. HP requires private connectivity. Caddy and the tunnel are managed independently. Check that no research job is running or queued on HP and that execution workers can safely rotate on Oracle.

```sh
npm ci --prefix frontend
HP_HOST=user@hp SSH_KEY=~/.ssh/hp_server_ed25519 bash deploy/release.sh backtesting
OCI_HOST=ubuntu@oracle SSH_KEY=~/.ssh/oci_algo bash deploy/release.sh algo
```

For UI-only changes set FRONTEND_ONLY=1 to rotate just nginx after verifying that the backend, dependencies and app manifest match the running release. For UI and HTTP handler changes only, ROUTES_ONLY=1 requires matching dependencies, schema and worker code and leaves jobs running. Set BUILD_ONLY=1 to package and import-check the images without starting services or running migrations. This stages the images with the local latest tag. Run only one release per host. The script sends a tracked source subset and compiled assets, applies migrations and replaces application services individually. It leaves Postgres, Redis and ingress running. Check /revision.txt, /api/health, /openapi.json and container health. Confirm the expected service and the absence of opposite-side APIs. Check the worker logs for feed or permission failures.

## Recovery

Before rollout record the previous revision and back up local Postgres in custom format. Save old image IDs until all checks pass. For a code rollback with a compatible schema, check out the previous split revision and run the same deployment command. For a schema problem, restore a backup to a separate database and reconcile newer writes first. Keep execution disabled in any recovery copy. Never start duplicate schedulers.

## Execution limits

The realtime loop consumes WebSocket events subject to pacing. Public book misses share an in-flight read per symbol within each process. Disconnects invalidate stream caches and inactive symbols expire. Protection has a separate loop and database pool. The system cannot guarantee fill price or zero slippage. Review market depth, partial fills, rejections, fees and reconciliation events. No live order is required to run the regression suite.
