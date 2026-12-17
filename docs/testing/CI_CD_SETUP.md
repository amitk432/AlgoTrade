# CI/CD Setup & Live GitHub Pages Reporting

## Workflows (`.github/workflows/`)

| Workflow | Trigger | Purpose |
| --- | --- | --- |
| `ci-pr.yml` | PR, push to `main`, manual | Backend lint + PG migrations + pytest, frontend tests + Vite build, Docker packaging, security audits (`pip-audit`, `npm audit`, Trivy), unified Playwright + Allure across 5 browsers (`chromium` 1/2 & 2/2, `firefox`, `webkit`, `mobile-chromium`, `mobile-webkit`), dual GitHub Pages deployment (**Custom Report** + **Allure Report**), and Brevo/Gmail Glass Infographic email delivery. |
| `nightly-regression.yml` | Daily `02:00 UTC`, manual | Full cross-browser unified Playwright + Allure suite, fetches prior Allure trend history, deploys updated **Custom Report** + **Allure Report** to GitHub Pages. |
| `security-testing.yml` | PR, push to `main`, weekly Monday `03:30 UTC`, manual | `pip-audit`, `npm audit`, and Trivy secret/misconfig scan. |
| `backtest-matrix.yml` | Weekly Sunday `03:20 UTC`, manual | Validates all 4,032 scenario classifications via Playwright Backtest Matrix suite + preview campaign (optional self-hosted historical runner). |
| `deploy-oci.yml` | Manual (`workflow_dispatch`) | Gates OCI deployment on passing `ci-pr.yml` and `security-testing.yml` for the exact `main` commit SHA, then executes read-only health verification. |
| `deployment-validation.yml` | `workflow_run` completion | Dispatches consolidated Glass Infographic QA email with live Custom + Allure Pages links for Nightly, Matrix, and Production Gate runs. |

## Dual Live GitHub Pages URLs

Updated automatically after every mainline test run with Allure `history/` preserved across runs:

- **Portal Home**: `https://amitk432.github.io/AlgoTrade/`
- **Custom QA Report (Dedicated)**: `https://amitk432.github.io/AlgoTrade/custom/`
- **Allure Report (Dedicated)**: `https://amitk432.github.io/AlgoTrade/allure/`
- **Playwright Cross-Browser Report**: `https://amitk432.github.io/AlgoTrade/playwright/`

## Required GitHub Environments & Secrets

- `github-pages` environment: enabled for GitHub Actions Pages deployment.
- `qa-reporting` environment:
  - Variables: `QA_REPORT_ENABLED=true`, `QA_SMTP_HOST=smtp-relay.brevo.com`, `QA_SMTP_FROM=info@amitkumartech.in`, `QA_REPORT_RECIPIENTS=amitkumar0432@gmail.com`
  - Secrets: `QA_SMTP_USER`, `QA_SMTP_PASSWORD` (or Gmail fallback `QA_GMAIL_ADDRESS`, `QA_GMAIL_APP_PASSWORD`)
