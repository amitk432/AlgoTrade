# Deployment guide

The full procedure is in [SPLIT_APPS.md](../architecture/SPLIT_APPS.md). This page covers this release.

## Before

1. Merge only after CI passes, including the new nginx and backup checks.
2. Take a backup: see [BACKUP_AND_RECOVERY.md](BACKUP_AND_RECOVERY.md).
3. Confirm `SMTP_HOST` is set in the server's `.env`. Sign-up and password reset now fail with 503 without it.
4. Do not set `DEV_EMAIL_OTP` on a server.
5. Prefer a time with no open live trade. Workers restart one at a time and finish their current check first.

## Deploy

```sh
git switch main && git pull --ff-only
npm ci --prefix frontend
OCI_HOST=ubuntu@<oracle-host> SSH_KEY=~/.ssh/oci_algo bash deploy/release.sh algo
HP_HOST=<user>@<hp-host> SSH_KEY=~/.ssh/hp_server_ed25519 bash deploy/release.sh backtesting
```

Do not use `FRONTEND_ONLY` or `ROUTES_ONLY`: dependencies, the schema and the Compose file all change. Migration 039 adds one table and touches no existing data.

## After

| Check | Expected |
| --- | --- |
| `https://algo.amitkumartech.in/api/ready` | `{"status":"ready","database":"ok"}` |
| `/revision.txt` | The deployed commit |
| `curl -sI -H 'Accept-Encoding: br' https://algo.amitkumartech.in/assets/<file>.js` | `content-encoding: br` |
| Sign in with an existing account | Works, and upgrades the stored hash |
| `docker compose logs realtime-worker protection` | JSON lines, no repeated errors |

Check again five minutes later. This VM can look healthy at first and slow down afterwards.
