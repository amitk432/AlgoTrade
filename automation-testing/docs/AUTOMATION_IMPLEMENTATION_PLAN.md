# Test Coverage Matrix, Implementation Plan & Requirement Gaps

## 1. Test Coverage Matrix
- **API Suites (`automation-testing/api/tests/`):** `smoke/`, `sanity/`, `functional/`, `regression/`, `integration/`, `contract/`, `security/`, `database/`, `reliability/`, `backtesting/`.
- **UI Suites (`automation-testing/ui/tests/`):** `smoke/`, `sanity/`, `functional/`, `regression/`, `e2e/`, `accessibility/`, `visual/`, `responsive/`, `cross-browser/`.
- **Backtest Matrix (`automation-testing/backtest-matrix/`):** `hourly-weekday-matrix.yaml`, generator (`4,032` cases), validator, resumable SQLite runner, 7×(24×24) HTML heatmaps.

## 2. Implementation Plan
1. Discovery & Oracle Baseline (Complete)
2. API Framework + Mocks + Contract + Security + Financial Tests
3. Playwright UI Framework + Page/Component Objects + E2E + A11y + Responsive + Visual
4. 4,032-Case Backtest Matrix Generator, Classifier, Resumable Runner & HTML Report
5. Locust Performance + GitHub Actions CI/CD Workflows (`.github/workflows/`)
6. Verification Execution & Final Report

## 3. Documented Gaps & Discrepancies
1. **Overnight Manual Backtest Behavior:** `StraddleHours.validate_hours` allows overnight exits (`exit_time <= 17:30`) ONLY when `entry_time >= 17:30`. Reverse-time combinations where `entry_time < 17:30` (`e.g., 14:00 -> 10:00`) or `exit_time` falls between `17:31` and `entry_time` are rejected with HTTP 422 and are classified as negative validation tests (`2,100` cases out of `4,032`).
2. **Pre-2020 Weekly Data:** `deribit.duckdb` starts in 2016, but daily-expiry straddle replay starts `2020-02-04` (`straddle_dates()`).
3. **Production Safe Mode:** Real Delta Exchange orders and full 4,032-case matrix runs are disabled in default CI/PR pipelines.
