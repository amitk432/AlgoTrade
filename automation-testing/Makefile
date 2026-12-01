SHELL := /bin/zsh
PYTHON ?= ../backend/.venv/bin/python
PYTEST ?= ../backend/.venv/bin/pytest
RUFF ?= ../backend/.venv/bin/ruff
CONFIRM ?= 0
WORKERS ?= 2
DAY ?= Monday
CASE_ID ?= BT-MATRIX-MON-E0900-X1700
CAMPAIGN_ID ?= latest
SHARD_INDEX ?= 0
TOTAL_SHARDS ?= 7

.PHONY: test-setup test-api test-ui test-all test-smoke test-sanity test-regression test-e2e \
        test-security test-performance test-accessibility test-visual test-cross-browser \
        test-financial test-data-integrity backtest-generate backtest-preview backtest-smoke \
        backtest-regression backtest-pairwise backtest-exhaustive backtest-day backtest-case \
        backtest-resume backtest-failed backtest-shard test-report test-clean

test-setup:
	cd api && $(PYTHON) -m pip install -r requirements.txt || true
	cd ui && npm install && npx playwright install chromium

test-api:
	cd api && $(PYTEST) -m "not backtest_exhaustive and not requires_full_dataset" --junitxml=../reports/api-junit.xml

test-ui:
	cd ui && npx playwright test --project=chromium

test-all: test-api test-ui

test-smoke:
	cd api && $(PYTEST) -m "smoke" --junitxml=../reports/api-smoke-junit.xml
	cd ui && npx playwright test tests/smoke/ --project=chromium

test-sanity:
	cd api && $(PYTEST) -m "sanity"
	cd ui && npx playwright test tests/sanity/ --project=chromium

test-regression:
	cd api && $(PYTEST) -m "regression and not backtest_exhaustive"
	cd ui && npx playwright test tests/regression/ --project=chromium

test-e2e:
	cd ui && npx playwright test tests/e2e/ --project=chromium

test-security:
	cd api && $(PYTEST) -m "security"

test-performance:
	cd performance && $(PYTHON) -m locust -f locustfile.py --headless -u 5 -r 1 -t 15s --host http://localhost:8080 --only-summary

test-accessibility:
	cd ui && npx playwright test tests/accessibility/ --project=chromium

test-visual:
	cd ui && npx playwright test tests/visual/ --project=chromium

test-cross-browser:
	cd ui && npx playwright test tests/cross-browser/

test-financial:
	cd api && $(PYTEST) -m "financial_accuracy"

test-data-integrity:
	cd api && $(PYTEST) tests/database/test_duckdb_integrity.py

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
	$(PYTHON) backtest-matrix/runners/run_matrix.py --mode full_matrix --workers $(WORKERS)

backtest-day:
	$(PYTHON) backtest-matrix/runners/run_matrix.py --mode weekday --day $(DAY) --workers $(WORKERS)

backtest-case:
	$(PYTHON) backtest-matrix/runners/run_matrix.py --mode individual_case --case-id $(CASE_ID)

backtest-resume:
	$(PYTHON) backtest-matrix/runners/run_matrix.py --mode resume --campaign-id $(CAMPAIGN_ID) --workers $(WORKERS)

backtest-failed:
	$(PYTHON) backtest-matrix/runners/run_matrix.py --mode failed_only --campaign-id $(CAMPAIGN_ID) --workers $(WORKERS)

backtest-shard:
	@if [ "$(CONFIRM)" != "1" ]; then echo "Refusing sharded run without CONFIRM=1"; exit 1; fi
	$(PYTHON) backtest-matrix/runners/run_matrix.py --mode full_matrix --shard-index $(SHARD_INDEX) --total-shards $(TOTAL_SHARDS) --workers $(WORKERS)

test-report:
	@echo "Reports directory: automation-testing/reports/" && ls -la reports/

test-clean:
	rm -rf reports/* ui/playwright-report ui/test-results api/.pytest_cache
