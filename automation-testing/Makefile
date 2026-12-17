SHELL := /bin/bash
PYTHON ?= $(abspath ../backend/.venv/bin/python)
PYTEST ?= $(PYTHON) -m pytest
BROWSER ?= chromium
ENV ?= local
DAY ?= Monday
WORKERS ?= 2
CONFIRM ?= 0
CASE_ID ?= BT-MATRIX-MON-E0900-X1700
CAMPAIGN_ID ?= latest
SHARD_INDEX ?= 0
TOTAL_SHARDS ?= 7
API_BASE_URL ?= http://127.0.0.1:8010
ASSET ?= btc
MARKER ?= not backtest_exhaustive and not requires_full_dataset
MATRIX = API_BASE_URL="$(API_BASE_URL)" $(PYTHON) backtest-matrix/runners/run_matrix.py
LOCAL_ENVIRONMENTS := local test ci
UI = cd ui && npm exec -- playwright test
API = cd api && $(PYTEST)
GATE_REPORT = reports/consolidated
UI_REPORT ?= reports/ui-results.json
PERF_REPORT ?=
REPORT_SOURCES ?= --source backend=reports/backend-junit.xml --source api=reports/api-junit.xml \
                  --source frontend=reports/frontend-junit.xml --source financial=reports/financial-junit.xml \
                  --source trading-safety=reports/trading-safety-junit.xml --source exchange-safety=reports/exchange-safety-junit.xml \
                  --source smoke=reports/api-smoke-junit.xml --source ui=$(UI_REPORT) --source reporting=reports/reporting-junit.xml

.PHONY: check-isolated test-setup test-api test-api-smoke test-ui test-all test-smoke test-sanity test-regression test-e2e \
        test-security test-performance test-accessibility test-visual test-cross-browser test-responsive \
        test-financial test-trading-safety test-data-integrity test-database test-contract test-reporting \
        test-positive test-negative test-reliability test-deployment backtest-generate backtest-preview backtest-smoke \
        backtest-regression backtest-pairwise backtest-exhaustive backtest-day backtest-case \
        backtest-resume backtest-failed backtest-shard report-generate report-charts report-allure report-open email-preview email-report test-report test-clean

check-isolated:
	@test -n "$(filter $(ENV),$(LOCAL_ENVIRONMENTS))" || { echo 'Use ENV=local, test or ci for isolated suites'; exit 2; }

test-setup:
	python3 -m venv ../backend/.venv
	$(PYTHON) -m pip install -r api/requirements-ci.txt -r reporting/requirements-charts.txt
	npm ci --prefix ../frontend
	npm ci --prefix reporting
	cd ui && npm ci && npm exec -- playwright install chromium firefox webkit

test-api: check-isolated
	$(API) -m "$(MARKER)" --junitxml=../reports/api-junit.xml

test-api-smoke: check-isolated
	$(API) -m smoke --junitxml=../reports/api-smoke-junit.xml

test-ui: check-isolated
	$(UI) --project="$(BROWSER)"

test-all: test-api test-ui test-reporting

test-smoke: test-api-smoke
	$(UI) tests/smoke/ --project="$(BROWSER)"

test-sanity: check-isolated
	$(UI) --grep '@sanity' --project="$(BROWSER)"

test-regression: test-api test-ui

test-e2e: check-isolated
	$(UI) tests/e2e/ --project="$(BROWSER)"

test-security: check-isolated
	$(API) -m security

test-performance: check-isolated
	mkdir -p reports
	cd performance && $(PYTHON) -m locust -f locustfile.py --headless -u 5 -r 1 -t 15s --host "$(API_BASE_URL)" --csv ../reports/locust --html ../reports/Performance_Report.html --only-summary

test-accessibility: check-isolated
	$(UI) tests/accessibility/ --project="$(BROWSER)"

test-responsive: check-isolated
	$(UI) tests/responsive/ --project="$(BROWSER)"

test-visual: check-isolated
	cd ui && QA_VISUAL=1 npm exec -- playwright test tests/visual/ --project="$(BROWSER)"

test-cross-browser: check-isolated
	$(UI)

test-financial: check-isolated
	$(API) -m financial_accuracy --junitxml=../reports/financial-junit.xml

test-data-integrity: check-isolated
	$(API) tests/database/test_duckdb_integrity.py

test-database: check-isolated
	$(API) -m 'database and not requires_full_dataset'

test-contract: check-isolated
	$(API) -m contract

test-positive: check-isolated
	$(API) -m 'positive or functional'

test-negative: check-isolated
	$(API) -m negative

test-reliability: check-isolated
	cd ../backend && $(PYTEST) tests/unit/test_micro_runtime.py tests/unit/test_delta_request_errors.py

test-trading-safety: check-isolated
	cd ../backend && $(PYTEST) tests/unit/test_algo_engine.py tests/unit/test_algo_live_exit.py tests/unit/test_algo_margin_mode.py tests/unit/test_balance_protection.py tests/unit/test_emergency_stop.py tests/unit/test_protection_exit_cost.py tests/unit/test_trading_permissions.py --junitxml=../automation-testing/reports/trading-safety-junit.xml
	$(API) -m trading_safety --junitxml=../reports/exchange-safety-junit.xml

test-reporting: check-isolated
	$(PYTEST) reporting/tests --junitxml=reports/reporting-junit.xml

test-deployment:
	@test "$(ENV)" = production_read_only || { echo 'Use ENV=production_read_only for approved public checks'; exit 2; }
	$(PYTHON) scripts/deployment_check.py --output reports/deployment

report-generate:
	QA_COMMIT_SHA="$$(git rev-parse HEAD)" QA_BRANCH="$$(git branch --show-current)" $(PYTHON) reporting/aggregate_results.py --output $(GATE_REPORT) $(REPORT_SOURCES)

	cp ../docs/testing/REQUIREMENTS_TRACEABILITY_MATRIX.csv $(GATE_REPORT)/
	@if [ -n "$(PERF_REPORT)" ]; then $(PYTHON) reporting/performance_summary.py --metrics "$(PERF_REPORT)" --summary $(GATE_REPORT)/summary.json; fi

report-charts:
	$(PYTHON) reporting/generate_charts.py --summary $(GATE_REPORT)/summary.json

report-allure:
	cd reporting && npm exec -- allure generate ../$(GATE_REPORT)/allure-results -o ../$(GATE_REPORT)/allure-html --clean
	cd $(GATE_REPORT) && zip -q -r -FS Allure_Report.zip allure-html

report-open:
	@printf '%s\n' "$(abspath $(GATE_REPORT)/Test_Execution_Summary.html)"

email-preview:
	$(PYTHON) reporting/send_email.py --summary $(GATE_REPORT)/summary.json --output reports/email

email-report:
	$(PYTHON) reporting/send_email.py --summary $(GATE_REPORT)/summary.json --output reports/email --send

backtest-generate:
	$(PYTHON) backtest-matrix/generators/generate_matrix.py

backtest-preview:
	$(PYTHON) backtest-matrix/generators/generate_matrix.py --preview-only

backtest-smoke:
	cd api && $(PYTEST) tests/backtesting/test_matrix_smoke.py

backtest-regression:
	cd api && $(PYTEST) tests/backtesting/test_matrix_regression.py

backtest-pairwise:
	cd api && $(PYTEST) -m "backtest_pairwise"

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
	@echo "Reports directory: automation-testing/reports/" && ls -la reports/

test-clean:
	rm -rf reports/* ui/playwright-report ui/test-results api/.pytest_cache
