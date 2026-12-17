# Delta Research QA implementation report

**Release decision for the verified run — NO-GO.** The consolidated run passed 423 of 428 unique executions (98.83%). Five browser checks failed. Zero skips, blocks or automatic retries appeared in the consolidated inputs. Historical backtest executions, hosted workflow runs and unimplemented scenarios are outside that denominator.

## Repository audit and coverage

The audit inventoried 86 application OpenAPI operations, four FastAPI documentation endpoints, 14 ORM entities, and Alembic source head 031. The [source inventory](SOURCE_INVENTORY.md) lists React routes, module files and workers. The [requirements reconciliation](REQUIREMENTS_DISCREPANCIES.md) resolves current Gold product scope, leverage, central email, saved run permissions, fees, scheduling, migration state and trading modes. Commit `dcb8fff` expressly removed the earlier zero-fill retry from `9a7c19a`; the current scheduled trading rule remains one attempt per day.

Passing API tests observed 80 of the 86 OpenAPI operations. Thirteen operations had a successful response, 76 had a negative response and 74 had an authorization rejection. Categories overlap. The [module coverage report](AUTOMATION_COVERAGE_REPORT.md) gives the source-level breakdown. The base catalog contains 352 collected cases using one representative Playwright project. The traceability matrix covers 41 tracked requirements and business rules. Candidate links exist for 38, with the related scope gaps documented in each row. The [test catalog](MASTER_TEST_CASE_CATALOG.html) and [traceability matrix](REQUIREMENTS_TRACEABILITY_MATRIX.html) are also available as CSV.

## Implementation

| Area | Changes |
|---|---|
| API and data | Replaced the shared/destructive database fixture with per-process SQLite and network denial. Added signup/OTP/reset/session checks, bearer coverage derived from OpenAPI, selected response contracts, disposable schema checks and per-operation status evidence. |
| Browser | Added Login and Backtesting page objects, theme component and context fixture. Updated trading confirmations and Gold replay assertions. Wired isolated Vite config with no upstream proxy, five projects, Axe checks, nine viewport widths, and reviewed macOS Chromium sign-in snapshots. |
| Financial and trading | Added independent Decimal fee/P&L goldens and properties, a stateful HTTP exchange ledger and assertions for entry intent, partial fill, lost response, reduce-only unwind and scheduled duplicate-entry prevention. |
| Runtime | Added disposable PostgreSQL, Redis, research/algo/protection/scheduler services and Mailpit definitions, with egress isolation. Added the archival mount override, authenticated local matrix targeting and a guarded Locust smoke. |
| CI and OCI | Extended PR CI, nightly browser testing and matrix workflows. Added defensive security and trusted completion workflows. Added exact-commit release checks to the opt-in OCI workflow and retained the server's provisioned archives and environment during managed deployments. |
| Reports | Generated Allure and Playwright HTML, raw and sanitized JUnit, JSON, CSV, HTML financial/performance summaries, and PNG charts. Verified Gmail MIME and EML preview with no external send. |

## Actual execution

| Lane | Passed | Failed | Evidence |
|---|---:|---:|---|
| Backend unit and integration | 206 | 0 | Disposable PostgreSQL 17, including OTP attempts and advisory-lock coverage |
| API automation | 106 | 0 | Includes two local read-only archive checks and 4,032 schema classifications |
| Frontend unit | 13 | 0 | Vite/TypeScript build also passed |
| Playwright Chromium | 19 | 0 | Pinned browser |
| Playwright Firefox | 18 | 1 | Authenticated header overflow |
| Playwright WebKit | 19 | 0 | Pinned browser |
| Mobile Chromium | 17 | 2 | Header and trading permission controls |
| Mobile WebKit | 17 | 2 | Trading permission control and intermittent portfolio tab |
| macOS Chromium visual comparison | 1 | 0 | Two approved-candidate screenshots, then a comparison with updates disabled |
| Reporting unit | 7 | 0 | MIME, escaping, size, missing configuration, retry and deduplication |

Mandatory API smoke (6), financial (9), backend safety (68) and exchange-ledger safety (1) were executed as separate subsets and were deduplicated in the totals. The 95-case cross-browser run completed in approximately 124 seconds. The summed duration across unique recorded cases was 437.263 seconds. Browser retries were disabled for that run. The mobile WebKit ledger test subsequently passed two standalone diagnostic executions. The original failure remains in the consolidated total.

PostgreSQL clean migration, head verification and 031→030→031 round trip passed. Backend overall line coverage was 63.20%, with 45.88% branch coverage. The observed finance helper branch coverage was 100%, while the algo engine was approximately 60%. The configured overall and critical-surface targets remain open. Ruff, Playwright TypeScript, workflow schema validation, Compose YAML parsing and deployment shell syntax validation passed. GitHub-hosted execution was unavailable in the local workspace.

Locust's persisted sample reported 58 requests, zero failures, 7 ms P95 and 11 ms P99 with five synthetic users over 15 seconds. The final console reported 59 requests, reflecting its later sample. This smoke used a loopback application with SQLite and a route allowlist. It does not measure full-stack capacity, protection polling or research contention.

## Defects and remaining blockers

| ID | Priority | Evidence and disposition |
|---|---|---|
| QA-UI-001 | P2 | The authenticated 360 px account control extended past the viewport in Firefox and mobile Chromium. In the final cross-browser run the right edge was approximately 372 px. `TC-DASH-UI-001` preserves the regression. |
| QA-UI-002 | P1 | Mobile Chromium and mobile WebKit could open Trading permission, but the Live trading radio remained outside the actionable viewport. `TC-MODE-UI-001` preserves the failure and makes no live API call. |
| QA-UI-003 | P2 | Mobile WebKit remained on the performance view after the Daily ledger click in the cross-browser run. Both isolated repeats passed. The issue remains an intermittent failure with unknown root cause. |
| QA-INFRA-001 | P1 | Full Docker Compose and Mailpit execution requires a Docker host. Local PostgreSQL and isolated application fallback were verified. |
| QA-ARCHIVE-001 | P1 | Matrix classification passed for 1,932 valid and 2,100 negative cases. The full historical replay campaign needs the isolated archive runner and a reviewed mount. |
| QA-CI-001 | P1 | Protected GitHub environments, restricted artifact visibility, OCI secrets and actual Gmail delivery require repository setup. No deployment, production probe or email delivery was executed during this change. |

The [gap analysis](TEST_GAP_ANALYSIS.md) covers the remaining feature-level, API contract, provider, security, fault-injection, performance and financial cases. The missing production `/testing` route remains classified as absent. Durable cross-run mail deduplication, independently verified historical trends, broader reporting artifacts and deployment worker-state evidence remain open.

## Setup and evidence access

Run `make -C automation-testing test-setup`, then `make -C automation-testing test-smoke` or `make -C automation-testing test-regression`. For a combined report use `make -C automation-testing report-generate`. Point `UI_REPORT` to `reports/cross-browser/ui-results.json` when aggregating a cross-browser run. Run `make -C automation-testing report-charts report-allure email-preview` for the charts, Allure and HTML/EML. Java is required for Allure. Use `report-open` to print the report location.

- [Consolidated execution summary](../../automation-testing/reports/consolidated/Test_Execution_Summary.html)
- [Playwright cross-browser report](../../automation-testing/reports/cross-browser/playwright-html/index.html)
- [Allure HTML report](../../automation-testing/reports/consolidated/allure-html/index.html)
- [QA email preview](../../automation-testing/reports/email/qa-report.html)

The [GitHub and OCI guide](CI_CD_SETUP.md) lists the six workflows and trigger conditions, the production environment approvals, and the read-only default dispatch. The [Gmail setup guide](GMAIL_REPORTING_SETUP.md) documents the Google App Password, the three required QA secrets, a dry run and the authorized send command. Hosted artifacts are available from the workflow run's Artifacts section after repository configuration.
