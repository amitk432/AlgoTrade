SHELL := /bin/bash
TEST_ENV ?= local
BROWSER ?= chromium
HEADLESS ?= true
PYTHON ?= $(abspath ../backend/.venv/bin/python)
PW := TEST_ENV=$(TEST_ENV) BROWSER=$(BROWSER) HEADLESS=$(HEADLESS) npx playwright test
TSX := npx tsx

DAY ?= Monday
WORKERS ?= 2
CONFIRM ?= 0
CASE_ID ?= BT-MATRIX-MON-E0900-X1700
CAMPAIGN_ID ?= latest
SHARD_INDEX ?= 0
TOTAL_SHARDS ?= 7
API_BASE_URL ?= http://127.0.0.1:8010
ASSET ?= btc
MATRIX = API_BASE_URL="$(API_BASE_URL)" $(PYTHON) backtest-matrix/runners/run_matrix.py
LOCAL_ENVIRONMENTS := local test ci

.PHONY: help check-isolated test-setup install-browsers typecheck lint test-all test-smoke test-sanity \
        test-auth test-trading test-api test-database test-financial test-trading-safety test-security \
        test-reliability test-accessibility test-responsive test-performance test-deployment test-visual \
        test-e2e test-regression test-chrome test-firefox test-webkit test-mobile-chromium test-mobile-webkit \
        report-generate report-charts report-allure pages-prepare email-preview email-report \
        backtest-generate backtest-preview backtest-smoke backtest-regression backtest-exhaustive \
        backtest-day backtest-case backtest-resume backtest-failed backtest-shard test-report test-clean

help:
	@echo "Delta Research Automation Testing Framework (TypeScript + Playwright)"
	@echo "  make test-setup              Install node/playwright dependencies & Python venv"
	@echo "  make typecheck lint          Run TypeScript compiler and ESLint checks"
	@echo "  make test-smoke              Run P0/P1 smoke suite"
	@echo "  make test-sanity             Run sanity suite"
	@echo "  make test-financial          Run decimal precision, fee, oracle & backtest-matrix schema checks"
	@echo "  make test-trading            Run dashboard, backtesting, algo trading, portfolio, protection, settings"
	@echo "  make test-security           Run OWASP, header, secret hygiene & exchange ledger safety tests"
	@echo "  make test-all                Run complete Playwright suite (excludes visual baselines)"
	@echo "  make report-generate         Aggregate results, RTM, charts, Allure & GitHub Pages portal"
	@echo "  make email-preview           Render sanitized HTML & EML without sending live SMTP"
	@echo "  make email-report            Send live QA report via configured Brevo/Gmail STARTTLS relay"

check-isolated:
	@test -n "$(filter $(TEST_ENV),$(LOCAL_ENVIRONMENTS))" || { echo 'Use TEST_ENV=local, test or ci for isolated suites'; exit 2; }

test-setup:
	npm ci --no-audit --no-fund
	npm ci --prefix ../frontend --no-audit --no-fund
	npx playwright install chromium firefox webkit

install-browsers:
	npx playwright install --with-deps chromium firefox webkit

typecheck:
	npm run typecheck

lint:
	npm run lint

test-all: check-isolated
	$(PW)

test-smoke: check-isolated
	$(PW) tests/smoke

test-sanity: check-isolated
	$(PW) tests/sanity

test-auth: check-isolated
	$(PW) tests/authentication tests/authorization

test-trading: check-isolated
	$(PW) tests/dashboard tests/backtesting tests/algo_trading tests/portfolio tests/protection tests/settings

test-api: check-isolated
	$(PW) tests/api tests/authentication tests/authorization

test-database: check-isolated
	$(PW) tests/database

test-financial: check-isolated
	$(PW) tests/financial tests/backtest_matrix

test-trading-safety: check-isolated
	cd ../backend && $(PYTHON) -m pytest tests/unit/test_algo_engine.py tests/unit/test_algo_live_exit.py tests/unit/test_balance_protection.py tests/unit/test_emergency_stop.py tests/unit/test_protection_exit_cost.py tests/unit/test_trading_permissions.py tests/unit/test_mailer.py --junitxml=../automation-testing/reports/trading-safety-junit.xml
	$(PW) tests/protection tests/security/owasp-and-exchange-ledger.spec.ts

test-security: check-isolated
	$(PW) tests/security tests/authorization

test-reliability: check-isolated
	$(PW) tests/reliability

test-accessibility: check-isolated
	$(PW) tests/accessibility

test-responsive: check-isolated
	$(PW) tests/responsive

test-performance: check-isolated
	$(PW) tests/performance

test-deployment:
	$(PW) tests/deployment

test-visual: check-isolated
	QA_VISUAL=1 $(PW) tests/visual

test-e2e: check-isolated
	$(PW) tests/e2e

test-regression: check-isolated
	$(PW) --grep-invert "@visual"

test-chrome: check-isolated
	TEST_ENV=$(TEST_ENV) BROWSER=chrome HEADLESS=$(HEADLESS) npx playwright test tests/smoke tests/sanity tests/e2e

test-firefox: check-isolated
	TEST_ENV=$(TEST_ENV) BROWSER=firefox HEADLESS=$(HEADLESS) npx playwright test --grep @ui

test-webkit: check-isolated
	TEST_ENV=$(TEST_ENV) BROWSER=webkit HEADLESS=$(HEADLESS) npx playwright test --grep @ui

test-mobile-chromium: check-isolated
	TEST_ENV=$(TEST_ENV) BROWSER=mobile-chromium HEADLESS=$(HEADLESS) npx playwright test --grep @ui

test-mobile-webkit: check-isolated
	TEST_ENV=$(TEST_ENV) BROWSER=mobile-webkit HEADLESS=$(HEADLESS) npx playwright test --grep @ui

report-generate:
	$(TSX) reporting/runPipeline.ts --skip-email

report-charts:
	$(TSX) reporting/generateCharts.ts --summary reports/summary.json

report-allure:
	npx allure generate reports/allure-results -o reports/allure-html --clean
	cd reports && zip -q -r -FS Allure_Report.zip allure-html

pages-prepare:
	$(TSX) reporting/preparePagesSite.ts

email-preview:
	$(TSX) reporting/runPipeline.ts --email-dry-run

email-report:
	$(TSX) reporting/sendEmail.ts

backtest-generate:
	$(PYTHON) backtest-matrix/generators/generate_matrix.py

backtest-preview:
	$(PYTHON) backtest-matrix/generators/generate_matrix.py --preview-only

backtest-smoke:
	$(PW) tests/backtest_matrix --grep "@smoke"

backtest-regression:
	$(PW) tests/backtest_matrix

backtest-exhaustive:
	@if [ "$(CONFIRM)" != "1" ]; then echo "Refusing exhaustive 4,032-case run without CONFIRM=1"; exit 1; fi
	CONFIRM=$(CONFIRM) $(MATRIX) --asset "$(ASSET)" --mode full_matrix --workers $(WORKERS)

backtest-day:
	$(MATRIX) --asset "$(ASSET)" --mode weekday --day "$(DAY)" --workers $(WORKERS)

backtest-case:
	$(MATRIX) --asset "$(ASSET)" --mode individual_case --case-id "$(CASE_ID)"

backtest-resume:
	$(MATRIX) --asset "$(ASSET)" --mode resume --campaign-id "$(CAMPAIGN_ID)" --workers $(WORKERS)

backtest-failed:
	$(MATRIX) --asset "$(ASSET)" --mode failed_only --campaign-id "$(CAMPAIGN_ID)" --workers $(WORKERS)

backtest-shard:
	@if [ "$(CONFIRM)" != "1" ]; then echo "Refusing sharded run without CONFIRM=1"; exit 1; fi
	CONFIRM=$(CONFIRM) $(MATRIX) --asset "$(ASSET)" --mode full_matrix --shard-index $(SHARD_INDEX) --total-shards $(TOTAL_SHARDS) --workers $(WORKERS)

test-report:
	@echo "Reports directory: automation-testing/reports/" && ls -la reports/ || true

test-clean:
	rm -rf reports/* artifacts/* test-results/* playwright-report/* allure-results/* allure-report/* .tmp-runs/*

.PHONY: test-mt5
test-mt5: check-isolated
	$(PW) tests/backtesting/mt5-backtesting.spec.ts

.PHONY: test-mt5-connections
test-mt5-connections: check-isolated
	$(PW) tests/backtesting/mt5-connections-algo.spec.ts
