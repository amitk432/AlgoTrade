# Test gap analysis

| Priority | Area | Evidence available | Open acceptance criteria |
|---|---|---|---|
| P0 | Isolation and release controls | Temporary SQLite, outbound denial, mock-only browser, fixed public GET checks, CI prerequisites | Verify Compose networking and disposable PostgreSQL on a Docker runner. Verify hosted branch protection, environment reviewers, trust settings and deployment inputs. |
| P0 | Algo/trading safety | Existing engine and authorization tests, HTTP exchange ledger, live confirmation and close-only UI cases, strict report gates | Integrated worker concurrency and restart, one-attempt persistence across ticks, recovery from indeterminate fills, full emergency stop race and audited allow/deny matrix. |
| P0 | Protection | Exact threshold, realizable P&L, depth and permission tests | Restart persistence with PostgreSQL, duplicate closures, per-account quota backoff under contention and measured latency under research load. |
| P0 | Authentication | Real signup/OTP/password-reset lifecycle in-process, absent-bearer checks for all protected operations | Approved OAuth/Supabase provider emulation, expiry, concurrent OTP and auth-session operations, operator/user authorization coverage and nginx regression. |
| P0 | Financial calculations | Independent Decimal option fee/P&L, goldens and properties, existing BTC/Gold replay and cost tests | Independent ROI, Sharpe, drawdown, funding, SL/TP and full ledger reconciliation oracles for every applicable path. Approved exchange parity observation. |
| P1 | Backtesting | Schema exercised across 4,032 cases, existing causal replay fixtures, local DuckDB read-only checks and mocked Gold replay UI | Full historical dataset run, sweep ranking/retry/export verification, checksum provenance, paired asset/cost/boundary scenarios. |
| P1 | API contracts and data | Runtime inventory, pass-only request/status observations, disposable SQLite schema test, PostgreSQL migration steps in CI | JSON schema conformance for responses across all routes, positive/negative request coverage, recognized previous releases and PostgreSQL downgrade verification. |
| P1 | Portfolio and profile | Existing reconciled-ledger unit tests, populated risk/order UI and auth lifecycle | Full provider outages, all settings persistence, crypto/DB parity, paginated CSV evidence, order edit/cancel/fill cycles. |
| P1 | Reliability and load | Existing worker/429/error regression and guarded Locust entry | Actual load/soak baseline, resource metrics, fault injection, worker contention and recovery acceptance. |
| P1 | Reporting | JUnit, JSON, CSV, browser HTML, Allure results, QA Gmail preview and local SMTP simulation | Hosted report delivery, durable cross-run dedupe, broader artifact attachments, performance/security reports and trend baselines. |
| P2 | UX and accessibility | Axe login scan and nine viewport checks; authenticated dashboard, risk and portfolio coverage | Authenticated 360 px account control regression, manual accessibility assessment, platform-reviewed visual baselines and remaining authenticated screen widths. |

The [traceability matrix](REQUIREMENTS_TRACEABILITY_MATRIX.html) marks candidate links as partial. Deprecated modules lack executable feature tests by design. Release approval also requires review of critical gaps that fall outside the configured automated gate.
