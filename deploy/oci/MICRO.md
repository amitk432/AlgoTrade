# Operating AlgoTrade on a 1 GB Oracle Ubuntu VM

## What was measured

On 15 December 2026, the production host exposed 952 MiB RAM, two virtual CPUs and 4 GiB swap. Swap in use rose from 1,734 to 2,537 MiB between two observations. The first short sample showed about 7–8 MiB/s of swap reads and 65–79% CPU steal. Linux reported zero OOM kills since boot. The algo and protection containers passed their heartbeat checks in both observations.

One XAUT result was 222,852,515 bytes. Two PostgreSQL sessions had selected backtest results over eight minutes earlier, one still waiting to send data. A PostgreSQL process and the API accounted for about 641 and 426 MiB of swap respectively in one snapshot. This points to a large response as a likely contributor. It does not establish the cause of every stall. CPU steal reflects host contention outside the application.

## Service layout

Use the base Compose file with `deploy/oci/docker-compose.micro.yml`. Keep one instance each of the trading loops and the minute scheduler.

| Service | Work | Micro settings |
| --- | --- | --- |
| realtime-worker | Algo decisions and position monitoring | 1 s default interval, 2,048 CPU shares, background emails |
| protection | Balance checks | Existing configured interval and quota floor, 2,048 CPU shares |
| portfolio-scheduler | Snapshots and digests | Separate 60 s schedules with independent timeouts and heartbeats |
| backend | Authentication, API, previews and result reads | One Uvicorn worker, 224 MiB RAM, 288 MiB RAM plus swap |
| worker | BTC summaries, sweeps and both Gold engines | One Celery solo process, 256 MiB RAM, 352 MiB RAM plus swap, 0.65 CPU ceiling, 256 CPU shares |
| postgres | Application state, summaries and compressed day records | 40 MB shared buffers, 1 MB work memory per operation, 30 connections |
| redis | Celery queue, progress and short result references | 48 MB dataset limit, no eviction. A full broker can refuse submissions |
| frontend and caddy | Static assets, reverse proxy and TLS | Local frontend build, rotated container logs |

CPU shares matter under contention. Memory limits apply per container. Leave room for Ubuntu, Docker, filesystem cache, database connections and brief migration or health-check processes. DuckDB uses one thread and a 64 MB buffer limit per database in the API and research worker. It can spill to container disk. Python allocations and other native buffers count towards the container limit too.

## Behavior and limits

- Run one research job at a time. Additional jobs wait in Redis. Micro mode returns HTTP 503 on a broker outage. No background API threads take over the job. Redis persistence is disabled in this profile, so drain queued jobs before recreating Redis.
- Gold endpoints in micro mode return HTTP 202 with `job_id`. Poll `GET /api/backtests/jobs/{job_id}`. The frontend supports immediate and queued results. Gold Futures polls for up to one hour. Gold Options polls until a terminal status while the run is open. Refresh browser tabs after rollout.
- New Gold options runs on micro, and runs longer than 30 days elsewhere, store compressed replay bars by day. The Process dialog uses `GET /api/gold/options/{backtest_id}/timeline/{day}`. Existing inline results still work below the 25 MiB opening limit. Oversized historical blobs stay untouched and return 413. Rerun them to get the new format. Options requests accept up to 5,501 calendar days.
- Gold perpetual requests on micro accept 100,000 signal bars including the ten-day warmup. For longer periods increase the signal timeframe or shorten the range. The engine reads minute data in two-week blocks. Strategy indicators still need the signal history.
- Sweep CSVs and temporary perpetual responses use the shared `backtest_exports` volume. They expire after 24 hours. The next sweep or perpetual job removes expired exports. Saved perpetual runs remain on `gold_data`.
- Do not enable embedded Celery Beat on micro. The portfolio scheduler owns the minute jobs. Keep the realtime and protection processes running independently of the queue.
- Run large archive rebuilds and exhaustive matrices off the trading VM. Resource ceilings can still interrupt extreme jobs. If CPU steal or sustained swap traffic continues during normal usage, move research to a separate machine with access to the database, broker and required shared archives and volumes, or resize the VM.

## Deployment and rollback

Schedule a maintenance window when the interruption to automated trading and protection is safe. The deployment can recreate PostgreSQL, Redis and the live loops. Check outstanding jobs and back up the database, Gold data, deployment files and server environment. The script syncs the local `.env` and uses rsync with deletion, so confirm the local configuration and archives correspond to the intended server. Preserve the previous release for rollback.

From the repository root, with `OCI_HOST` and `SSH_KEY` set for the intended host, run

```bash
COMPOSE_FILE=deploy/oci/docker-compose.micro.yml bash deploy/oci/deploy.sh
```

The migration container applies Alembic 025. This adds a table with cascading deletion by backtest ID. Existing result columns are unchanged. New Gold volumes initialize for UID 65534. For an existing volume check write access to the Gold backtests directory before accepting jobs.

Run the following checks on the VM from the deployed repository.

```bash
compose_micro() { docker compose -f docker-compose.yml -f deploy/oci/docker-compose.micro.yml "$@"; }
compose_micro ps -a
compose_micro exec -T postgres psql -U postgres -d algotrade -c 'SELECT version_num FROM alembic_version'
compose_micro exec -T worker sh -c 'test -w /srv/backtest-exports && { test -w /srv/gold-data/backtests || test -w /srv/gold-data; }'
compose_micro exec -T redis redis-cli LLEN celery
curl -fsS http://127.0.0.1:8000/health
docker stats --no-stream
free -m
vmstat 1 10
cat /proc/pressure/memory
compose_micro exec -T worker cat /sys/fs/cgroup/memory.events
```

Allow the scheduler to complete its first minute. Confirm the API, protection, realtime worker and scheduler are healthy. Test a short saved replay and open a day in Process. Confirm snapshot timestamps advance for connected accounts. Watch swap in/out, steal time and memory pressure through a longer run. Heartbeats alone cannot verify exchange latency or order execution.

To roll back during a safe window, drain the research queue, restore the previous source and configuration together and explicitly use the micro override. Keep the additive table to preserve daily records. Older clients cannot display the new daily timelines. Downgrading migration 025 removes those records. Never remove production volumes as part of a code rollback.

## Production rollout on 15 December 2026

The selective rollout installed the frontend, API, single research worker, portfolio scheduler and additive migration 025. Redis received the 48 MB limit and no-eviction policy at runtime. The Compose file preserves these values when Redis is recreated. PostgreSQL and the realtime and protection containers retained their running versions because live positions were open. Their CPU shares were already 2,048 for each trading process. At the next safe maintenance window, apply the remaining Compose settings and updated trading image, including the asynchronous email change. Confirm no outstanding trading work and drain the broker before a full replacement.

Both stalled reads cleared after the old API stopped. One post-startup sample showed 599 MiB swap in use, 338 MiB available RAM, zero long-running queries and recent portfolio snapshots. CPU steal still ranged from 61 to 78 percent in that short sample. The deployed host was checked without submitting test trades or running a production stress test.

## Local validation

The test used an isolated Docker network, disposable PostgreSQL and Redis volumes, cached runtime images with the updated source mounted, the micro limits, local market archives and no exchange credentials. Caddy and active live accounts were excluded. Docker Desktop had more than 1 GB available in total. This is a service-level test, not a reproduction of Oracle CPU contention.

- A standalone 2024 Gold options replay went from 274 to 110 MiB peak process RSS, and from 1.56 to 3.67 seconds. All 305 trades and the separately collected daily bars had matching hashes. Summary JSON dropped from 15,602,365 to 273,092 bytes before adding storage metadata.
- Two Docker replays covering 2015–2025 each produced 2,963 traded sessions. The runs completed in about 32 and 38 seconds. Health requests during the runs took at most 44 ms. Worker cgroup peaks were about 245 and 185 MiB including cache, with zero swap peak and zero OOM kills.
- The same stack completed a two-month perpetual replay with 85 trades, a seven-session BTC summary and a 66-combination sweep. Checks covered saved result equality, one-day timeline retrieval, owner deletion, cascading cleanup and CSV retrieval.
