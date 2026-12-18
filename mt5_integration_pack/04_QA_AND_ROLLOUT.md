# QA, implementation milestones and laptop rollout

Status: planned. Do not represent any test as passed until run in the real repository. No production or personal-account connectivity is assumed.

## 1. Milestone gates
| Phase | Deliverable | Gate |
|---|---|---|
| 0 | Read-only repo discovery and host inventory | Actual file map, baseline commands/results, OS/runtime, DB/Redis, worker topology, disk and memory; report mismatches; no secrets |
| 1 | Agent, mock MT5, import/catalog/coverage | Offline fixture passes on Linux; Windows package optional and separate; real smoke if permitted; corrupted/partial/untrusted import rejected |
| 2 | Candle simulator and financial tests | Independent Decimal goldens; causal replay, cost/margin/stop policy, deterministic outputs, no live calls |
| 3 | API, worker, persistence | Auth/ownership, job lifecycle, cap/timeout/idempotency, existing Delta contracts, local disposable migration if needed |
| 4 | React integration | Tab/deep link, form, data status, job, result, save/open/delete, error/empty state, accessibility, balance masking |
| 5 | Release candidate and local rollout | All P0 fixture paths, regression tests, load profiling, docs, flag disabled by default, rollback rehearsed; actual broker results or explicit blocker |
| 6 (separate approval) | Tick replay, automatic sync and AI context | Bid/ask test suite and chunk-boundary ordering; no silent bar fallback; resource and security gates |
| 7 (separate approval) | Optimization/walk-forward/MQL5 comparison | Out-of-sample boundaries, bounded grid, validation with independent equivalent strategy |

## 2. Test matrix (minimum)
| Area | Required cases |
|---|---|
| Agent | MT4/wrong terminal, absent wheel/terminal, identity mismatch, `None` vs empty, `last_error` sanitized, symbol suffix discovery, UTC and inclusive-end filter, closed bar exclusion, chunk retries, interrupted export, no mutation call |
| Import | Hash mismatch, wrong schema/version, duplicates/conflict, bad OHLC, NaN, negative volume, unknown gaps, known closures only with evidence, symlink/path traversal, excessive files/bytes, atomicity, idempotency, snapshot pinning, permission defaults |
| Causality | EMA warmup, no future signal, next-open fill, no fill beyond end, unknown gap failure, no current bar spread at open, no lookahead in resampling or conversion, no data source fallback |
| Finance | Long/short, fixed and prior-bar spread, slippage once, commission twice, signed swap credit/debit, rollover/triple day, invalid lot step, margin rejection, unsupported modes and currencies, cost units, equity/ledger reconciliation |
| Execution | Gap-through SL both directions, gap TP convention, both SL/TP touched conservative outcome, same-bar after entry, reversal ordering, no duplicate entry, end forced liquidation reason |
| Metrics | Zero trades, one trade, all wins/losses, no variance, drawdown from equity, costs not double-counted, zero denominators, no NaN/Infinity, determinism |
| API/worker | Disabled flag, auth, IDOR for job/dataset/result, operator privileges, queue saturation, oversized request/result, cancellation/race, worker crash/retry, duplicate delivery, timeout, retention, no public path/secret disclosure |
| Saved runs | MT5 discriminator, private by default, permitted sharing, `run_by`, creator-only delete, 25 MB guard, old Delta runs reopen unchanged, old saved schemas still parse |
| Frontend | 360/768/1024/1920 px, dark/light/system, keyboard, loading/empty/error, deep link, route/back, date/timezone, server validation, cancel if offered, exports, balance mask, asset switch stale cache, no MT5 calls when disabled |
| Isolation | MT5 code never imports/invokes Delta order APIs or MT5 trade mutations, backend works without MT5 wheel, worker queue does not starve protection/algo loops, no live handoff |
| P1 ticks | Real same-ms events retained, chunk boundaries no accidental duplicates, flag-aware quotes, invalid/stale/crossed quotes, strict missing interval, actual spread no double charge, deterministic replay |

## 3. Synthetic finance oracles (NOT XM terms)
Use clearly labeled mock linear CFD with USD profit/account currency, contract size 100 units/lot, volume 0.10 lot, point 0.01, valid volume step 0.01, and separately explicit supported margin rule. These are artificial values, not claimed broker specs.

- Long: bid open 100.00; fixed spread 2 points -> ask 100.02; adverse slippage 1 point -> fill 100.03. Bid exit 101.00 -> fill 100.99. Gross = (100.99−100.03)×10 = 9.60 USD. Commission 2 USD/lot/side -> 0.20 each, total 0.40. Signed swap −0.30 USD -> net 8.90. Spread/slippage already embedded; do not subtract again.
- Short: bid open 100.00 -> fill 99.99; bid exit 99.00 plus spread -> ask 99.02, adverse slippage -> fill 99.03. Gross = (99.99−99.03)×10 = 9.60 USD. Same commission, signed swap +0.10 -> net 9.30.
- Long stop at bid 99.50, next open bid 99.00, adverse slip 0.01 -> exit 98.99, not 99.50. Short stop triggered by ask analogously. Bar with both thresholds inside -> stop first, record ambiguous counter.
- Equity sequence 1000, 1100, 990, 1050 -> max drawdown 110 / 1100 = 10%. Metrics use exact full series not chart sample.
- Margin example ONLY under explicitly supported synthetic rule: notional = 100 × 10 = 1000, leverage 10 -> margin 100; entry fee 0.20, virtual free funds 100 -> reject. Verify separate price basis, rounding, supported mode and stop-out limitations.
- Add property tests: zero-cost symmetric price moves; no trade when warmup not complete; monotonic drawdown peak; no duplicated fees; immutable input hash; no timestamps after requested end; predictable same-snapshot repeat.

## 4. Existing regression and local testing
Run actual project commands after inspecting scripts/Makefiles. The README documents:
```bash
cd backend && ruff check . && pytest -q
# from repo root in a separate shell:
cd frontend && npm ci && npm test && npx tsc --noEmit -p . && npm run build
# from repo root:
make -C automation-testing test-smoke
make -C automation-testing test-api
make -C automation-testing test-financial
make -C automation-testing test-trading-safety
make -C automation-testing test-ui
```
Use mocked exchanges/test databases and fixture data; inspect commands before running to ensure they do not send live requests or use production database. Run applicable `test-cross-browser`, backtest matrix smoke and CI security checks if supported. Verify Alembic current head (docs mention 031, code is authoritative); only disposable local Postgres for migration round trip. Record exact commands, commit, environment, pass/fail/skip counts, failures existing before changes vs new. Do not invent results or hide skipped tests. Do not use real credentials in CI. If baseline fails, do not fix unrelated issues without approval; show impact and isolate.

## 5. Laptop capacity and rollout
1. Detect Windows/Linux, Docker Desktop/WSL2/native runtime, Python architecture, existing compose command, CPU threads, disk space, physical/available RAM and active resource policies. User confirmed HP i7/16 GB, not OS or free storage. Do not change OS/sleep/WSL settings automatically. Back up local DB and configuration using verified safe processes; no data loss or production DB mutations.
2. Implement feature flag disabled; run isolated offline fixture end-to-end. If native Windows available, install official MT5 terminal and separate venv only with operator approval; verify intended account/server and permitted data access. Use already authenticated terminal or read-only local access, not web credentials. No VPS or Wine required in this case. If Linux-only, use authorized Windows export or stay in fixture mode.
3. Operator exports a small sample (e.g. available week of M15, exact symbol), validates and imports. Compare raw bar counts/UTC/sample prices with terminal; record actual history and current vs historical spec assumptions. Expand toward three years in chunks only after checks. No promise of history availability. No funding/order calls.
4. Start with one MT5 job; if Docker/WSL in use consider 6–8 GB budget only after measuring existing services; 1–2 GB query memory, 1–2 threads initially, 100k bars/job conservative starting cap (configurable after test). 50–100 GB free SSD planning target for longer archives, actual need based on measured bytes/row and desired tick scope. Keep at least 20% disk headroom or an operator-set threshold, whichever is stricter. Do not blindly allocate full memory. Record host/worker RSS, CPU, disk, queue wait, job duration and peak live-worker/protection heartbeat/latency. Measure baseline with no MT5 and under representative MT5 loads; predefine acceptable regression tolerance with operator (proposed <=10% p95 degradation and no missed configured heartbeat/deadline), reduce capacity if violated. Never intentionally stress production trading accounts or interfere with protection; use mock/staging load first.
5. Enable locally, test authorized user and operator, inspect all existing tabs and saved runs; no global auth/trading mode changes. Observe resource logs, clean temporary files safely, verify restart and terminal-offline rerun. Do not deploy externally or expose agent publicly.

## 6. Rollback and handover
Disable MT5 flag and stop only MT5 worker/agent, leave Delta workers and protection running. Drain/cancel MT5 tasks with existing supported mechanisms, preserve published snapshots/results and logs. Restore previous application version only if schema compatibility verified; prefer forward-compatible migrations, never destructive rollback against production. Test rollback on disposable DB and record data recovery steps. Update root PRD/README to reflect actual local deployment and new module, retain historical OCI alternative as applicable, update docs index, OpenAPI/API catalog, environment example, local runbook, QA results and release notes. Provide a final implementation report with file list, acceptance criteria traceability, exact test evidence, observed performance and remaining blockers.
