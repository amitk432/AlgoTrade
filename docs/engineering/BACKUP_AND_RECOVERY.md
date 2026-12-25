# Backup and recovery

**Status: the scripts exist and nothing is installed.** No automatic backup runs on either server until the steps below are done.

| Target | Value |
| --- | --- |
| RPO (most data you could lose) | 24 hours with a daily backup |
| RTO (time to restore) | Not measured on real data. The restore test prints its duration |
| Retention | 14 newest (`BACKUP_KEEP`) |
| Encryption | AES-256-CBC, PBKDF2 with 600,000 rounds |

## Install on a server

```sh
openssl rand -hex 32 > ~/.backup-key && chmod 600 ~/.backup-key
BACKUP_KEY_FILE=~/.backup-key ~/algo-trading-platform/current/deploy/backup.sh
```

The release that includes this change puts the script on the server. Then add a daily cron entry at a quiet time:

```cron
30 13 * * * BACKUP_KEY_FILE=$HOME/.backup-key BACKUP_COPY_TO=<user>@<other-host>:db-backups/ $HOME/algo-trading-platform/current/deploy/backup.sh >> $HOME/db-backups/backup.log 2>&1
```

- **Store the key and the server's `.env` in a password manager.** Without the key the backups cannot be read. Without `AUTH_SECRET` the saved exchange keys inside them cannot be decrypted.
- `BACKUP_COPY_TO` sends each backup to a second machine. Without it, losing the VM loses the backups too.
- `BACKUP_PING_URL` is called after success, and with `/fail` appended after a failure. Point it at a monitor that also alerts when no call arrives.
- For the HP server set `COMPOSE_PROJECT=delta-research`.

Each run reads the whole encrypted file back before keeping it. A failed run leaves no partial file and exits with an error.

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
