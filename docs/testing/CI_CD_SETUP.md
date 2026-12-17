# CI and release controls

| Workflow | Triggers | Function |
|---|---|---|
| CI — PR & Main Validation | PR, main push, manual | PostgreSQL migrations, backend/API/financial/safety/matrix tests, inventory freshness, Docker/Compose verify, security audit, Chromium + Firefox + WebKit + Mobile UI suites, Allure & Playwright merge, GitHub Pages live deploy & QA email |
| Defensive Security Checks | PR, main push, scheduled, manual | Dependency advisories (`pip-audit`, `npm audit --audit-level=critical`) and defensive source/manifest scanning |
| Nightly Regression | Nightly, manual browser selection | API regression and Chromium, Firefox, WebKit and mobile profiles |
| Exhaustive Backtest Matrix | Weekly schema validation, manual preview/campaign | Runtime validation of all 4,032 classifications and archival campaign when dedicated data infrastructure is configured |
| Production Deployment Gate (Read-Only Verify) | Manual on main | Public readiness-only by default. Select deploy to require exact-commit quality/security, approved OCI deployment and readiness |
| Trusted QA Completion Report | Nightly, matrix and deployment completion | Independent parent conclusion, job outcomes, QA SMTP and retained delivery evidence |

Configure required branch checks for the aggregate release-quality job and the defensive security job. Restrict `production` and `qa-reporting` environments to the protected default branch. Require a reviewer for production. Use `OCI_HOST`, `OCI_SSH_KEY` and `OCI_KNOWN_HOSTS` in the production environment. The managed job passes a checked-out SHA to the existing deployment script, retains the VM's provisioned environment and historical archives and validates the SSH host key. Set up the VM and data before the first managed attempt. Keep configured secrets outside repository checkout and artifacts.

In GitHub Actions, choose **Production Deployment Gate (Read-Only Verify)**, select `main`, optionally enter the correlation ID and leave `deploy` cleared for a readiness check. To deploy, first verify requirements and approved risk acceptance, then request the production environment approval through the workflow. The release uses OCI Compose, so its pinned source commit still depends on the host's Compose configuration, mounted data and base-image tags.

Review Caddy/nginx readiness, backend state, migration completion, research worker availability and heartbeat health in the approved operator context. Public probes verify only the frontend and HTTP API. Before rollback, identify active strategies and protection state, retain current deployment and database evidence, verify migration compatibility and obtain authorization. Re-deploy the last known approved source/artifact with the appropriate schema. Migration 031's dropped legacy SMTP values cannot be restored by downgrade.

Artifact storage must be private or organization-restricted before enabling live mail or uploading sensitive QA evidence. CI artifact retention is 7 days for advisory reports and 14 days for QA evidence. GitHub artifacts inherit repository access.
