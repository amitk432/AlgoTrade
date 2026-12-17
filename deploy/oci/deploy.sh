#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   OCI_HOST=ubuntu@<OCI_PUBLIC_IP> SSH_KEY=~/.ssh/oci_algo bash deploy/oci/deploy.sh
# Optional:
#   COMPOSE_FILE=deploy/oci/docker-compose.micro.yml   default 1 GB VM override (Caddy HTTPS)
#   GOLD_SYNC=1   after start, download/refresh XAUTUSD 1m history into the VM's gold_data volume and pin a
#                 snapshot (public Delta candles API, no credentials; first run takes several minutes)

: "${OCI_HOST:?Set OCI_HOST=ubuntu@<YOUR_OCI_PUBLIC_IP>}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE_DIR="${REMOTE_DIR:-~/algo-trading-platform}"
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new)
SYNC_EXCLUDES=()
if [[ "${OCI_USE_REMOTE_DATA:-0}" == "1" ]]; then
  SSH_OPTS=(-i "$SSH_KEY" -o BatchMode=yes -o StrictHostKeyChecking=yes)
  SYNC_EXCLUDES=(--exclude '/.env' --exclude '/automation-testing/reports/')
  ssh "${SSH_OPTS[@]}" "$OCI_HOST" "test -s ${REMOTE_DIR}/.env && test -d ${REMOTE_DIR}/options-data"
fi

echo "[0/3] Building the frontend locally (the VM only packages dist/)..."
(cd "$ROOT_DIR/frontend" && npm ci --no-audit --no-fund && npm run build)
test -f "$ROOT_DIR/frontend/dist/index.html"

echo "[1/3] Syncing application code + .env to ${OCI_HOST}:${REMOTE_DIR}..."
rsync -azP --delete "${SYNC_EXCLUDES[@]}" \
  --exclude '.git' \
  --exclude '/backups/' \
  --exclude '/trader/' \
  --exclude '/*.mov' \
  --exclude '.pytest_cache' \
  --exclude '.ruff_cache' \
  --exclude 'node_modules' \
  --exclude 'backend/.venv' \
  --exclude '__pycache__' \
  --exclude 'options-data' \
  --exclude 'backend/gold-data' \
  --exclude 'gold-*.log' \
  --exclude 'docs/ui-ux/screenshots' \
  -e "ssh ${SSH_OPTS[*]}" \
  "$ROOT_DIR/" "${OCI_HOST}:${REMOTE_DIR}/"

echo "[2/3] Syncing 2.6 GB options-data/ DuckDB archives (resumable)..."
if [[ "${OCI_USE_REMOTE_DATA:-0}" != "1" ]]; then
  rsync -azP --partial \
    -e "ssh ${SSH_OPTS[*]}" \
    "$ROOT_DIR/options-data/" "${OCI_HOST}:${REMOTE_DIR}/options-data/"
fi

COMPOSE_FILE="${COMPOSE_FILE:-deploy/oci/docker-compose.micro.yml}"

echo "[3/3] Building & starting Docker Compose stack on OCI VM (${COMPOSE_FILE})..."
ssh "${SSH_OPTS[@]}" "$OCI_HOST" "cd ${REMOTE_DIR} && COMPOSE_PARALLEL_LIMIT=1 BUILDX_NO_DEFAULT_ATTESTATIONS=1 docker compose -f docker-compose.yml -f ${COMPOSE_FILE} up -d --build --remove-orphans && docker image prune -f >/dev/null"

if [[ "${GOLD_SYNC:-0}" == "1" ]]; then
  echo "[4/4] Syncing XAUTUSD history into the gold_data volume (public market data only)..."
  ssh "${SSH_OPTS[@]}" "$OCI_HOST" "cd ${REMOTE_DIR} && docker compose -f docker-compose.yml -f ${COMPOSE_FILE} run --rm --no-deps backend sh -c 'python -m scripts.gold_data spec && python -m scripts.gold_data sync && python -m scripts.gold_data snapshot && python -m scripts.gold_data audit'"
fi

echo "Done! Check status with: ssh -i ${SSH_KEY} ${OCI_HOST} 'cd ${REMOTE_DIR} && docker compose -f docker-compose.yml -f ${COMPOSE_FILE} ps'"
