#!/usr/bin/env bash
# Deploy a tracked, mode-specific release to an existing split installation.
set -euo pipefail
cd "$(dirname "$0")/.."
case "$1" in
  algo)
    app=algo-trading; target=${OCI_HOST:?}; dir=algo-trading-platform
    project=algo-trading-platform; stack=oci; extra=(deploy/oci/Caddyfile deploy/oci/maintenance)
    ;;
  backtesting)
    app=backtesting; target=${HP_HOST:?}; dir=/srv/apps/algo-trading-platform
    project=delta-research; stack=hp; extra=(backend/scripts)
    ;;
  *) exit 2 ;;
esac
rev=$(git rev-parse HEAD)
ssh_opts=(-i "${SSH_KEY:?}" -o BatchMode=yes -o StrictHostKeyChecking=yes)
git diff --quiet HEAD -- apps frontend backend deploy || { echo "Commit release inputs first"; exit 1; }
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
# Share exact path exclusions with the Docker build.
while IFS= read -r path; do
  case "$path" in
    backend/*) extra+=(":(exclude)$path") ;;
  esac
done < "apps/$app/Dockerfile.backend.dockerignore"
git archive HEAD .dockerignore "apps/$app" backend/app backend/alembic backend/alembic.ini frontend/nginx.conf "${extra[@]}" | tar -x -C "$stage"
(cd frontend && VITE_APP_MODE="$1" npm run build -- --outDir "$stage/frontend/dist")
test -s "$stage/frontend/dist/index.html"
printf '%s\n' "$rev" > "$stage/frontend/dist/revision.txt"
export COPYFILE_DISABLE=1
tar -C "$stage" -czf - . | ssh "${ssh_opts[@]}" "$target" "set -e; cd $dir; test -s .env; mkdir -p releases/$rev; tar --no-same-owner -xzf - -C releases/$rev"
ssh "${ssh_opts[@]}" "$target" bash -s -- "$dir" "$rev" "$project" "$app" "$stack" "${BUILD_ONLY:-0}" "${FRONTEND_ONLY:-0}" "${ROUTES_ONLY:-0}" <<'REMOTE'
set -euo pipefail
cd "$1"
exec 9>.release.lock
flock -n 9
root=$PWD
cd "releases/$2"
export COMPOSE_PARALLEL_LIMIT=1
project=$3; app=$4; platform=$5
# Compose must never consume the remaining SSH script as container input.
dc() { docker compose --env-file "$root/.env" -p "$project" -f "apps/$app/docker-compose.$platform.yml" "$@" </dev/null; }
dc config -q
if [ "$7" = 1 ]; then
  # Reject partial rollouts if server code, dependencies or the deployment manifest changed.
  for part in backend "apps/$app"; do
    diff -qr "$root/current/$part" "$part"
  done
  dc build frontend
  if [ "$6" = 1 ]; then exit 0; fi
  dc up -d --no-deps frontend
  test "$(dc exec -T frontend cat /usr/share/nginx/html/revision.txt)" = "$2"
  ln -sfn "releases/$2" "$root/current"
  dc ps
  exit 0
fi
if [ "$8" = 1 ]; then
  # Only HTTP handlers and compiled UI assets can differ on a routes-only rollout.
  diff -qr "$root/current/apps/$app" "apps/$app"
  diff -qr --exclude=routes "$root/current/backend" backend
fi
dc build backend frontend
if [ "$platform" = oci ]; then
  module=algo_main
  imports="from app.workers import algo_loop, portfolio_loop, protection_loop"
  jobs=(portfolio-scheduler realtime-worker protection)
else
  module=backtest_main
  imports="from app.workers import worker, mt5_tasks, backtest_tasks; from scripts import gold_recorder"
  jobs=(worker mt5-worker gold-recorder)
fi
dc run --rm --no-deps -T --interactive=false backend python -c "from $module import app; $imports; print(app.title, len(app.openapi()['paths']))"
if [ "$6" = 1 ]; then exit 0; fi
if [ "$8" = 1 ]; then
  jobs=()
else
  dc run --rm --no-deps -T --interactive=false migrate
fi
# Leave Postgres, Redis, Caddy and persistent mounts running.
dc up -d --no-deps --wait --wait-timeout 120 backend
dc up -d --no-deps frontend
for job in "${jobs[@]}"; do
  dc up -d --no-deps --wait --wait-timeout 190 "$job"
done
dc exec -T backend python -c "from urllib.request import urlopen; print(urlopen('http://127.0.0.1:8000/api/health', timeout=5).read())"
test "$(dc exec -T frontend cat /usr/share/nginx/html/revision.txt)" = "$2"
ln -sfn "releases/$2" "$root/current"
dc ps
REMOTE
