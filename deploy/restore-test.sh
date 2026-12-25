#!/usr/bin/env bash
# Prove a backup restores, inside a throwaway container with no network. Never touches a live database.
# Usage: BACKUP_KEY_FILE=... deploy/restore-test.sh <file.dump.enc>   (run on a laptop or the HP server, not the 1 GB VM)
set -euo pipefail
file=${1:?Backup file}
: "${BACKUP_KEY_FILE:?}"
(cd "$(dirname "$file")" && sha256sum -c "$(basename "$file").sha256")
name="restore-test-$$"
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
started=$(date +%s)
docker run -d --name "$name" --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=restored postgres:17-alpine >/dev/null
ready=0
for _ in $(seq 60); do
  # The image starts a temporary server first, so wait for the real one (PID 1).
  if docker exec "$name" sh -c '[ "$(cat /proc/1/comm)" = postgres ] && pg_isready -q -U postgres -d restored'; then ready=1; break; fi
  sleep 1
done
[ "$ready" = 1 ]
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_KEY_FILE" < "$file" \
  | docker exec -i "$name" pg_restore -U postgres -d restored --no-owner --exit-on-error
sql() { docker exec "$name" psql -U postgres -d restored -Atc "$1"; }
revision=$(sql "select version_num from alembic_version")
[ -n "$revision" ]
echo "Restored in $(($(date +%s) - started))s. Schema revision $revision. Rows:"
for table in users algo_strategies algo_trade_cycles delta_trade_records; do echo "  $table $(sql "select count(*) from $table")"; done
