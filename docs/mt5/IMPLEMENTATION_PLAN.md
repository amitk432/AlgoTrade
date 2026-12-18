# Implementation plan

The checked-out development host is ARM64 macOS, with 74 GiB free disk at inspection. The untracked HP deployment override describes an Intel i7 WSL2 environment with 12 GB assigned RAM. The remote HP runtime and XM identity are unavailable for verification here. Preserve these existing untracked deployment files. Alembic head is 032; reuse the existing backtests table with mode `mt5`, private scoped routes and explicit exclusion from generic shared queries. No migration required.

1. Acquisition: standalone Windows CLI, official package isolated from backend; DuckDB Parquet snapshot writer and trusted import with UUID, SHA256, atomic publication, owner and coverage metadata. Synthetic fixture offline.
2. Replay: separate Decimal finance engine, bounded rows, causal EMA/hold, fixed spread, commission, rollover, margin, conservative stops and equity metrics. Reject unsupported contract and incomplete strict coverage.
3. API/worker: dedicated Celery queue, Redis admission/owner job record, existing auth and PostgreSQL saved rows with MT5 prefix; generic shared endpoints exclude MT5. Feature disabled by default; local opt-in compose override.
4. UI: existing Backtesting lazy asset component, Warm Glass, native trade table and masked metrics; polling, saved runs and export.
5. QA: fixture and financial tests, existing backend/frontend tests, document Windows/HP validation blockers. No deployment or trading actions.

Limits: one admitted job, 100k bars, 300-second task, 25 MB result; cap import rows/bytes and free disk. Risk: historical specs, broker calendar, unavailable terminal, worker restart and Redis eviction. Unknown gaps fail strict mode, explicit opt-in for partial coverage. FR-11.1–11.9 map to phases 1–4; P1/P2 deferred.

Execution evidence is recorded in [IMPLEMENTATION_REPORT.md](IMPLEMENTATION_REPORT.md), and the actual API/deployment instructions are in [LOCAL_RUNBOOK.md](LOCAL_RUNBOOK.md).
