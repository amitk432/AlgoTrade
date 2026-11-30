# Deployment Guide — Delta Research

## Local Development (Docker Compose)
```bash
./scripts/setup.sh
# or rebuild after code changes:
docker compose up -d --build
```
- Web UI: `http://localhost:8080`
- OpenAPI Docs: `http://localhost:8080/docs`

## Database Migrations (Alembic)
```bash
./scripts/migrate.sh
```
*(Current head: `012_balance_protection_trailing.py`)*

## Production Deployment (Oracle Cloud Infrastructure)
Production overrides live in `deploy/oci/` (`docker-compose.micro.yml`, `Caddyfile`, `deploy.sh`, `bootstrap-vm.sh`).
```bash
ssh -i ~/.ssh/oci_algo ubuntu@129.225.68.21 "cd ~/algo-trading-platform && ./deploy/oci/deploy.sh"
```
### Health Verification & Rollback
- **Health Check:** `curl -sI https://algotradedelta.duckdns.org | head -n 1` (expected `HTTP/2 200`).
- **Rollback:** `git checkout <previous-commit-sha>` on the VM and re-run `docker compose -f docker-compose.yml -f deploy/oci/docker-compose.micro.yml up -d --build`.
