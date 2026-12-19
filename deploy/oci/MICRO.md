# Oracle micro VM

See the [production release and rollback procedure](../../docs/architecture/SPLIT_APPS.md).
Run only the trading API, its web tier, Postgres, the realtime and protection loops and the portfolio scheduler.
Keep DuckDB, historical downloads and research queues on HP.

## What was measured

On 15 December 2026, the production host exposed 952 MiB RAM, two virtual CPUs and 4 GiB swap. Swap in use rose from 1,734 to 2,537 MiB between two observations. The first short sample showed about 7–8 MiB/s of swap reads and 65–79% CPU steal. Linux reported zero OOM kills since boot. The algo and protection containers passed their heartbeat checks in both observations.

One XAUT result was 222,852,515 bytes. Two PostgreSQL sessions had selected backtest results over eight minutes earlier, one still waiting to send data. A PostgreSQL process and the API accounted for about 641 and 426 MiB of swap respectively in one snapshot. This points to a large response as a likely contributor. It does not establish the cause of every stall. CPU steal reflects host contention outside the application.
