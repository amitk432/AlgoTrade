#!/usr/bin/env bash
# Encrypted Postgres backup. Run on the server from cron; see docs/engineering/BACKUP_AND_RECOVERY.md.
set -euo pipefail
umask 077
: "${BACKUP_KEY_FILE:?Path to a file holding the encryption passphrase}"
dir=${BACKUP_DIR:-$HOME/db-backups}
project=${COMPOSE_PROJECT:-algo-trading-platform}
db=${BACKUP_DB:-algotrade}
keep=${BACKUP_KEEP:-14}
test -s "$BACKUP_KEY_FILE"
[[ $keep =~ ^[1-9][0-9]*$ ]]
mkdir -p "$dir"
exec 9>"$dir/.lock"
flock -n 9 || { echo "Another backup is running" >&2; exit 1; }
out="$dir/$db-$(date -u +%Y%m%dT%H%M%SZ).dump.enc"
ping() { [ -z "${BACKUP_PING_URL:-}" ] || curl -fsS -m 10 -o /dev/null "$BACKUP_PING_URL$1" || true; }
finish() {
  status=$?
  rm -f "$out.partial"
  if [ "$status" -ne 0 ]; then echo "BACKUP FAILED ($status)" >&2; ping /fail; fi
}
trap finish EXIT

pg=$(docker ps -q -f "label=com.docker.compose.project=$project" -f "label=com.docker.compose.service=postgres")
[ -n "$pg" ] && [ "$(wc -l <<<"$pg")" -eq 1 ] || { echo "Expected exactly one running postgres container" >&2; exit 1; }
crypt() { openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$BACKUP_KEY_FILE" "$@"; }

# Low compression and nice: trading shares this machine's CPU.
docker exec "$pg" nice -n 19 pg_dump -U postgres -Fc -Z 1 "$db" | crypt -salt > "$out.partial"
# Read the whole file back: a truncated or undecryptable dump fails here, not on the day it is needed.
# pg_restore --list stops after the table of contents, so cat reads the rest; otherwise openssl gets a broken pipe.
tables=$(crypt -d < "$out.partial" | docker exec -i "$pg" sh -c 'pg_restore --list && cat >/dev/null' | grep -c 'TABLE DATA')
[ "$tables" -gt 0 ]
mv "$out.partial" "$out"
(cd "$dir" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")
if [ -n "${BACKUP_COPY_TO:-}" ]; then scp -q -o BatchMode=yes "$out" "$out.sha256" "$BACKUP_COPY_TO"; fi

# Names sort by time. Only files this script created match the pattern.
find "$dir" -maxdepth 1 -type f -name "$db-*.dump.enc" | sort -r | tail -n "+$((keep + 1))" | while IFS= read -r old; do
  rm -f -- "$old" "$old.sha256"
done
echo "Backup complete: $(basename "$out"), $tables tables, $(wc -c < "$out" | tr -d ' ') bytes"
ping ""
