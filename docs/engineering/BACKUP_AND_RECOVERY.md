# Backup and recovery

**Status: installed on the Oracle server on 25 December 2026**, daily at 21:30 IST through the systemd timer `algo-backup.timer`. The HP server copies them nightly. The HP server's own database is not covered by this script.

| Target | Value |
| --- | --- |
| RPO (most data you could lose) | 24 hours with a daily backup |
| RTO (time to restore) | Restoring the 2.6 MB production backup took 16 s on the HP server on 25 December 2026. Stopping workers and checking positions takes longer and has not been rehearsed |
| Retention | 14 newest on Oracle (`BACKUP_KEEP`). The HP server keeps every copy |
| Encryption | AES-256-CBC, PBKDF2 with 600,000 rounds |

## Install on a server

```sh
openssl rand -hex 32 > ~/.backup-key && chmod 600 ~/.backup-key
BACKUP_KEY_FILE=~/.backup-key ~/algo-trading-platform/current/deploy/backup.sh
```

The Oracle server has no cron, so `/etc/systemd/system/algo-backup.service` runs the script as `ubuntu` and `algo-backup.timer` starts it. Optional settings (`BACKUP_PING_URL`, `BACKUP_COPY_TO`) go in `~/.backup-env`.

```sh
systemctl list-timers algo-backup.timer   # next run
sudo systemctl start algo-backup.service  # run now
sudo journalctl -u algo-backup.service    # results
```

- **Store the key and the server's `.env` in a password manager.** Without the key the backups cannot be read. The saved exchange keys inside them are encrypted with `AUTH_SECRET`, or with `API_TOKEN` when `AUTH_SECRET` is empty, as it is on the Oracle server. Without that value they cannot be decrypted, and changing it makes the stored keys unreadable.
- `BACKUP_COPY_TO` sends each backup to a second machine. Without it, losing the VM loses the backups too.
- `BACKUP_PING_URL` is called after success, and with `/fail` appended after a failure. Point it at a monitor that also alerts when no call arrives.
- For the HP server set `COMPOSE_PROJECT=delta-research`.

Each run reads the whole encrypted file back before keeping it. A failed run leaves no partial file and exits with an error.

## Copy on the HP server

`oracle-backup-pull.timer` runs at 21:45 IST, after the Oracle backup, and copies new `.dump.enc` files to `/srv/backups/oracle-algo`. It then verifies every checksum. If the machine was off, it runs at the next start. A failed copy retries every 10 minutes.

- The HP server connects to Oracle with its own key, `/root/.ssh/oracle_backup_pull`. Oracle limits that key to reading `~/db-backups` through `rrsync -ro`.
- Existing copies are never overwritten or deleted, so a problem on Oracle cannot damage them.
- The backup key is not stored on the HP server. Supply it only for a restore, then remove it.

```sh
systemctl list-timers oracle-backup-pull.timer
systemctl start oracle-backup-pull.service
journalctl -u oracle-backup-pull.service
```

## Test a restore

Monthly, on a laptop or the HP server (not the 1 GB VM):

```sh
BACKUP_KEY_FILE=~/.backup-key deploy/restore-test.sh ~/db-backups/<file>.dump.enc
```

It restores into a temporary container with no network, prints the schema revision and row counts, and removes the container.

## Recover for real

1. Stop `realtime-worker`, `protection` and `portfolio-scheduler`. Manage open positions on Delta directly while they are stopped.
2. Keep the damaged database. Restore into a new one beside it.
3. Compare trades and positions with Delta. Anything after the backup exists only there.
4. Pause every algo in the restored copy before starting workers, so an old active flag cannot open a trade.
5. Point the app at the restored database and start the API, then the workers.
