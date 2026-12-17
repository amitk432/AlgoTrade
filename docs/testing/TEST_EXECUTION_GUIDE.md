# Test Execution Guide — Delta Research

## Unified Framework Commands (`automation-testing/`)

```bash
cd automation-testing
npm ci --no-audit --no-fund
npx playwright install chromium firefox webkit
npm run typecheck
npm run lint
```

### Suite Targets (`Makefile`)

- `make test-smoke` — Health, login/theme cycling, authenticated Terminal entry
- `make test-sanity` — Protected route redirects & full module navigation
- `make test-auth` — Signup/OTP/login/logout lifecycle, Live Trading phrase gate, tenant isolation
- `make test-trading` — Dashboard, BTC/Gold Backtesting, Algo Strategies CRUD/units, Portfolio/Orders, Balance Protection/Trailing/Breakeven, Profile Settings
- `make test-api` — OpenAPI discovery & strict Zod contract enforcement
- `make test-database` — Isolated SQLite WAL integrity & schema checks (+ read-only DuckDB archive checks when mounted)
- `make test-financial` — Exact decimal option fees, property-based invariants & 4,032-scenario backtest matrix schema/boundary verification
- `make test-security` — OWASP probes, static secret hygiene, lost-response partial-fill ledger reconciliation & Close Only reduce-only enforcement
- `make test-reliability` — Transient HTTP 503 recovery & atomic Emergency Stop
- `make test-accessibility` — Automated WCAG 2.2 AA Axe-core scans
- `make test-responsive` — Zero horizontal overflow across 9 viewports (`360px`–`1920px`)
- `make test-performance` — Autocannon read-API benchmark (`P95 <= 500ms`)
- `make test-visual` — Dark/light glass visual baseline checks (`QA_VISUAL=1`)
- `make test-e2e` — End-to-end authenticated trader journey

### Reporting, Allure & Dual GitHub Pages

```bash
make report-generate   # Aggregates results, exports non-Playwright cases to Allure, builds Allure HTML, Custom Report, Charts & Pages site
make email-preview     # Renders Glass Infographic email HTML & EML without sending SMTP
make email-report      # Sends live email via configured Brevo/Gmail STARTTLS relay
```

Live GitHub Pages destinations:
- Portal Home: `https://amitk432.github.io/AlgoTrade/`
- Custom QA Report: `https://amitk432.github.io/AlgoTrade/custom/`
- Allure Report: `https://amitk432.github.io/AlgoTrade/allure/`
- Playwright Report: `https://amitk432.github.io/AlgoTrade/playwright/`
