#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   OCI_HOST=ubuntu@<OCI_PUBLIC_IP> SSH_KEY=~/.ssh/oci_algo bash deploy/oci/deploy.sh

: "${OCI_HOST:?Set OCI_HOST=ubuntu@<YOUR_OCI_PUBLIC_IP>}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_ed25519}"
REMOTE_DIR="${REMOTE_DIR:-~/algo-trading-platform}"
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

SSH_OPTS=(-i "$SSH_KEY" -o StrictHostKeyChecking=accept-new)

echo "[1/3] Syncing application code + .env to ${OCI_HOST}:${REMOTE_DIR}..."
rsync -azP --delete \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude 'frontend/dist' \
  --exclude 'backend/.venv' \
  --exclude '__pycache__' \
  --exclude 'options-data' \
  -e "ssh ${SSH_OPTS[*]}" \
  "$ROOT_DIR/" "${OCI_HOST}:${REMOTE_DIR}/"

echo "[2/3] Syncing 2.6 GB options-data/ DuckDB archives (resumable)..."
rsync -azP --partial \
  -e "ssh ${SSH_OPTS[*]}" \
  "$ROOT_DIR/options-data/" "${OCI_HOST}:${REMOTE_DIR}/options-data/"

COMPOSE_FILE="${COMPOSE_FILE:-deploy/oci/docker-compose.prod.yml}"

echo "[3/3] Building & starting Docker Compose stack on OCI VM (${COMPOSE_FILE})..."
ssh "${SSH_OPTS[@]}" "$OCI_HOST" "cd ${REMOTE_DIR} && docker compose -f docker-compose.yml -f ${COMPOSE_FILE} up -d --build --remove-orphans"

echo "Done! Check status with: ssh -i ${SSH_KEY} ${OCI_HOST} 'cd ${REMOTE_DIR} && docker compose ps'"
