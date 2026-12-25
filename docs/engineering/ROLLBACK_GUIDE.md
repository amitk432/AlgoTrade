# Rollback guide

## Automatic

`deploy/release.sh` tags the running images as `:previous` before it builds. If a container, `/api/ready`, nginx or the revision check fails after the switch starts, it restores those images and the previous release folder, then exits with an error.

- It runs once. If the rollback also fails it prints `ROLLBACK INCOMPLETE` and stops. Check `docker compose ps` at once: a trading worker may be down.
- `current` moves only after every check passes.
- A lock prevents two releases at the same time.
- A failed build or migration stops before anything is switched.
- It does not cover a lost SSH connection or a problem that appears after the checks.

## Manual

```sh
git switch --detach <previous-commit>
OCI_HOST=ubuntu@<oracle-host> SSH_KEY=~/.ssh/oci_algo bash deploy/release.sh algo
```

## Database

Leave migration 039 in place. It only adds a table, and older code ignores it.

## Passwords after a rollback

**Accounts that signed in, signed up or changed password on the new release have Argon2id hashes, which older code cannot read.** After rolling back to a commit before this release, those people must reset their password or use Google sign-in. Nothing is lost, and rolling forward again fixes it. The automatic rollback has the same effect, but only for sign-ins during the few minutes of the release.
