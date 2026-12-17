# Automation implementation stages

| Stage | Implemented during this change | Remaining acceptance evidence |
|---|---|---|
| Discovery | Runtime/source endpoint inventory, PRD reconciliation, risk and coverage maps | Business owner signoff on remaining ambiguous order states |
| Foundation | Isolated API and browser fixtures, test Compose services and guarded command entry points | Docker and SMTP sink execution, archived fixtures provisioned on isolated runners |
| Core coverage | Authentication POM, backtest POM, theme and confirmation journeys, account lifecycle and bearer guard verification | Expand domain clients, POMs, API and UI scenarios against remaining confirmed functionality |
| Financial safety | Decimal fee and cashflow properties, reusable exchange request/fill ledger, existing critical safety suites gated | P0 database-backed concurrent worker and protection scenarios |
| Advanced quality | Browser projects, responsive coverage, more Axe tags, dependency/misconfiguration CI, guarded Locust | Reviewed visual baselines, load metrics, manual accessibility, recovery and rate-boundary integration |
| CI and reports | Two Chromium shards, per-suite checks, scoped deployment workflow, sanitized consolidation, SMTP preview and completion workflow | Hosted workflow execution, release approvals and verified mail transport |
| Execution and documentation | Available local runners, generated report and source catalogs | Full archive, OCI and application provider results remain unverified where local dependencies are unavailable |
