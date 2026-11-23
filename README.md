# Delta Research Terminal

A single-operator research and paper-trading application for Delta Exchange India. The API accepts a bearer token. Public WebSocket subscriptions carry market prices only.

## Run locally

Install Docker Compose and OpenSSL, then run `./scripts/setup.sh`. The script creates a private .env file with random credentials, builds the containers and runs the database migration. Visit http://localhost:8080 and enter the API_TOKEN from .env under Settings. Interactive API documentation is at http://localhost:8080/docs.

Fetch market snapshots under Markets. Save a moving-average or RSI strategy under Strategies. Under Backtesting, enter its numeric ID, symbol and hourly history window using Unix seconds. Check a queued job with GET /api/backtests/jobs/{job_id}. Completed reports appear under Backtesting. Paper orders fill at the current REST mark and update exposure atomically. Order quantity represents underlying units. The dashboard chart uses stored samples of the most recently sampled symbol.

The research simulation decides each hourly exposure from the preceding 20 completed bars, enters at the next open and closes at that bar's close. It deducts 0.1% per round trip. Reported drawdown is based on bar closes. Paper accounting tracks signed units and fills. It omits margin, contract multipliers, funding, liquidation and exchange queue behavior.

## Development

The backend targets Python 3.12+. From backend install requirements.txt and run pytest and ruff check. Export DATABASE_URL and API_TOKEN before starting uvicorn app.main:app. For frontend development run npm install and npm run dev in frontend. The Vite proxy targets port 8000.

Compose stores database and Redis data in named volumes. Use scripts/migrate.sh for schema upgrades. The production override adds restart policies and an API process health check. Use a TLS reverse proxy for remote access. API credentials grant access to the entire operator workspace.

Live order placement, exchange reconciliation and account-level risk enforcement are future work. Retrying a paper order creates a new order. Validate the deployment and venue-specific contract behavior before operational use.

## BTC options mark-price archive

Open BTC Options for the paginated BTC option mark-price table. Year and date filters use UTC. The archive service requests one-minute MARK candles for listed and expired BTC calls and puts. The fixed three-year request interval is recorded in btc-options-1m/window.json. Gzipped CSV files are partitioned by UTC year, day and option symbol. coverage.sqlite indexes completed exchange responses, including empty windows. Only returned minutes are exported.

Run `docker compose up -d archive` to start or resume and `docker compose logs --tail 10 archive` for progress. Keep Docker running during the historical backfill. Each completed partition is published atomically and checkpoints allow restarts.
