# Test execution guide

Run from the repository root. CI uses Python 3.12 and Node 24. The local Python dependency snapshot also runs on the tested Python 3.13 environment.

```sh
make -C automation-testing test-setup
make -C automation-testing test-smoke
make -C automation-testing test-regression
make -C automation-testing test-api MARKER=negative
make -C automation-testing test-financial
make -C automation-testing test-trading-safety
make -C automation-testing test-contract
make -C automation-testing test-accessibility
make -C automation-testing test-responsive
make -C automation-testing test-cross-browser
make -C automation-testing test-reporting
```

Set `BROWSER=chromium`, `firefox`, `webkit`, `mobile-chromium` or `mobile-webkit`. Playwright starts a loopback Vite preview on 4173. For an installed Chrome, set `QA_CHROMIUM_CHANNEL=chrome`. Failed checks retain traces and screenshots in the local Playwright output. Local `ENV` is `local`, `test` or `ci`. Remote staging is not registered as a permitted mutable target.

For the local disposable service stack, run the procedures below on a Docker host. The second command starts a short guarded baseline. Mailpit is accessible from the QA host at `http://127.0.0.1:8010/qa-mail/`. Save any required evidence before stopping the isolated services.

```sh
docker compose -f automation-testing/docker-compose.test.yml up -d --build
make -C automation-testing test-performance
docker compose -f automation-testing/docker-compose.test.yml down
```

Matrix preview and validation are independent of archive-backed execution.

```sh
make -C automation-testing backtest-preview
make -C automation-testing backtest-generate
make -C automation-testing backtest-smoke
make -C automation-testing backtest-regression
make -C automation-testing backtest-day DAY=Monday
make -C automation-testing backtest-exhaustive CONFIRM=1 WORKERS=2
```

The last two commands require the isolated gateway and read-only historical data for the supported BTC campaign. Commands fail when the QA marker or expected execution evidence is missing. CSV, JSON and HTML catalog output is in `backtest-matrix/manifests/`.

The production probe is separate and anonymous. Use `make -C automation-testing test-deployment ENV=production_read_only` only when the public checks are authorized. It reads the fixed HTTPS frontend and API health route with bounded retries and rejects redirects.

```sh
make -C automation-testing report-generate
make -C automation-testing report-open
make -C automation-testing email-preview
```

Read `automation-testing/reports/consolidated/Test_Execution_Summary.html` and `automation-testing/reports/email/qa-report.eml`. For hosted CI, open the workflow run and use its authenticated Artifacts section.

To use the archive override, set `QA_ARCHIVE_DIR` to a data-only directory containing the reviewed BTC DuckDB snapshot. Start both Compose files with `docker compose -f automation-testing/docker-compose.test.yml -f automation-testing/docker-compose.archive.yml up -d --build --wait`. For manual hosted campaigns, provision a private runner with label `delta-qa-archive` in the approved `qa-archive` environment and define the same variable there.

Run `make -C automation-testing report-allure` with Java installed to render Allure HTML. Open `automation-testing/reports/consolidated/allure-html/index.html` through the Allure server or the browser report path.

Use `make -C automation-testing test-visual` with the pinned Playwright Chromium on macOS for the checked-in sign-in baselines. Linux and other browser baselines require separate review. To propose a baseline, explicitly generate candidates using `QA_VISUAL=1 npx playwright test tests/visual --project=chromium --update-snapshots=missing` from the UI directory and review the image diff before including a baseline change.
