# Delta Research Automation Testing Framework (TypeScript + Playwright)

Unified end-to-end, API, financial-oracle, backtest-matrix, database, security/ledger, accessibility, responsive, performance, deployment, visual, and reporting automation framework.

## Directory Structure

```text
automation-testing/
├── config/                  # browser_config.ts, quality-gates.yml, requirements.json, environments/{local,test,ci,staging}.json
├── performance/             # Autocannon load benchmark helper (loadBenchmark.ts) + legacy locustfile.py
├── security/                # .gitleaks.toml, bandit.yaml, zap-baseline.conf
├── backtest-matrix/         # 4,032-scenario generator, manifests, resumable SQLite runner
├── reporting/               # TypeScript pipeline: aggregateResults, generateCharts, generateRtm, generateSummary, preparePagesSite, sendEmail, runPipeline
│   └── templates/           # Full-width Glass Infographic email template (deployment_report.html) & portal template (pages_index.html)
├── src/                     # Core abstractions, API clients, Zod schemas, SQLite WAL inspector, dual Mock Delta/NIM server, POM pages/components, financial oracles
├── tests/                   # Domain-organized Playwright suites (smoke, sanity, authentication, authorization, dashboard, backtesting, backtest_matrix, algo_trading, portfolio, protection, settings, api, database, financial, security, reliability, accessibility, responsive, performance, deployment, visual, e2e)
├── scripts/                 # inventory.py, deployment_check.py, targets.py, write_junit.mjs
├── Makefile                 # Single entry point for all local/CI targets
├── playwright.config.ts     # Single-browser profile config with Allure, HTML, JSON, JUnit & blob reporters
├── tsconfig.json
└── eslint.config.mjs
```

## Live Published Reports (GitHub Pages)

Updated automatically after every mainline test run (`ci-pr.yml` and `nightly-regression.yml`):

- **Portal Home**: `https://amitk432.github.io/AlgoTrade/`
- **Custom QA Report (Dedicated)**: `https://amitk432.github.io/AlgoTrade/custom/`
- **Allure Report (Dedicated, with History Trends)**: `https://amitk432.github.io/AlgoTrade/allure/`
- **Playwright Cross-Browser Report**: `https://amitk432.github.io/AlgoTrade/playwright/`

## Quick Start

```bash
cd automation-testing
npm ci && npx playwright install chromium
npm run typecheck && npm run lint
make test-smoke
make test-financial
make test-security
make report-generate        # Generates Custom Report, Allure HTML, Charts, RTM & GitHub Pages site
make email-preview          # Renders full-width Glass Infographic HTML & EML without sending SMTP
```

See also [Test Execution Guide](../docs/testing/TEST_EXECUTION_GUIDE.md), [CI/CD Setup](../docs/testing/CI_CD_SETUP.md), and [Quality Gates](../docs/testing/QUALITY_GATES.md).
