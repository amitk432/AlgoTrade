#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ ! -e .env ]; then
  (umask 077; set -C; echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" > .env; echo "API_TOKEN=$(openssl rand -hex 32)" >> .env)
fi
docker compose up -d --build
