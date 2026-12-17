# Deployment & Environment Guide

For Oracle Cloud 1 GB VM tuning, resource limits, health verification, and rollback steps, see the dedicated runbook: [`deploy/oci/MICRO.md`](../../deploy/oci/MICRO.md).

---

## 1. Deployment Modes

### Local Docker Compose (`docker-compose.yml`)
Starts the full local stack on `http://localhost:8080`:
- `postgres` (`postgres:17-alpine`), `redis` (`redis:7-alpine`), `migrate` (`alembic upgrade head`)
- `backend` (FastAPI on `127.0.0.1:8000`)
- `worker` (Celery research worker + Beat schedule)
- `realtime-worker` (`python -m app.workers.algo_loop`, `1s` cycle)
- `protection` (`python -m app.workers.protection_loop`, `200 ms` L2 book guard)
- `frontend` (Nginx serving Vite build on `127.0.0.1:8080`, proxying `/api` & `/docs`)
- Optional `gold-recorder` (`--profile gold`)

Bootstrap with `./scripts/setup.sh` or `docker compose up -d --build --remove-orphans`.

### OCI Production (`deploy/oci/`)
- **`deploy/oci/docker-compose.micro.yml`** (primary prod on 1 GB RAM / 2 vCPU Oracle VM behind Caddy automatic TLS on `https://algotradedelta.duckdns.org`): builds frontend locally via `deploy/oci/deploy.sh`, caps container memory (`backend: 224m`, `worker: 256m`, `DUCKDB_MEMORY_LIMIT=64MB`, `DUCKDB_THREADS=1`), runs Celery `--pool=solo --concurrency=1`, and isolates minute jobs into `portfolio-scheduler`.
- **`deploy/oci/docker-compose.prod.yml`**: generic multi-container production override without micro limits or Caddy (or optional Caddy block).
- **`OCI_USE_REMOTE_DATA=1`**: CI deploys preserve existing remote `.env` and `options-data/` DuckDB archives on the VM instead of overwriting them.

---

## 2. Database Migration Safety
- Alembic source head is **`031`** (`backend/alembic/versions/031_drop_user_smtp_columns.py`).
- Every deploy runs `migrate` (`alembic upgrade head`) before `backend`, `worker`, `realtime-worker`, `protection`, and `portfolio-scheduler` start.
- **Never run migrations locally while `.env` points `DATABASE_URL` at production Supabase.** Test schema changes against an ephemeral local Postgres container (`postgres:17-alpine`).

---

## 3. GitHub Actions CI/CD Workflows (`.github/workflows/`)
| Workflow | Trigger | Purpose |
|---|---|---|
| `ci-pr.yml` | PR / push to `main` / manual | Ruff lint, Alembic `031->030->031` Postgres check, Backend pytest + coverage, QA API & safety suites, Frontend tests + Vite build, Sharded Playwright Chromium tests, Quality gate aggregation + Allure HTML |
| `nightly-regression.yml` | Nightly cron / manual | Full regression + cross-browser suite |
| `backtest-matrix.yml` | Weekly cron / manual | Matrix schema validation + preview; historical matrix requires self-hosted `delta-qa-archive` runner & `CONFIRM=1` |
| `security-testing.yml` | PR / push / weekly | `pip-audit`, `npm audit`, Trivy secret/misconfig scan |
| `deployment-validation.yml` | After CI / OCI workflows | Aggregates job results and delivers trusted QA completion summary |
| `deploy-oci.yml` | Manual `workflow_dispatch` | Enforces prior `ci-pr.yml` + `security-testing.yml` pass on exact `HEAD` commit before running `deploy/oci/deploy.sh` and anonymous public `/health` check |

See [`docs/testing/CI_CD_SETUP.md`](../testing/CI_CD_SETUP.md) for required repository secrets and environment approvals.
