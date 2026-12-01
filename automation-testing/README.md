# Delta Research — Automation Testing Ecosystem

Independent UI (Playwright + TypeScript), API (Pytest + HTTPX + Hypothesis), Performance (Locust), Security, and 4,032-Case Backtesting Matrix automation framework for **Delta Research** (`algo-trading-platform`).

## Architecture

```mermaid
flowchart LR
  Make["Makefile / CLI"] --> API["API Suite (Pytest + HTTPX)"]
  Make --> UI["UI Suite (Playwright + TS)"]
  Make --> Matrix["4,032-Case Matrix Runner"]
  Make --> Perf["Locust Performance"]
  API --> Oracle["Independent Financial Oracle"]
  Matrix --> Oracle
  Matrix --> Checkpoint["SQLite Checkpoint Ledger"]
  API --> Target["FastAPI + Isolated DB / Mocks"]
  UI --> TargetUI["React + Vite + Nginx"]
```

## Quick Start

```bash
cd automation-testing
make test-setup          # Install API & UI test dependencies
make test-smoke          # Fast smoke suite (API + UI)
make test-api            # Full API regression (excludes exhaustive matrix)
make test-ui             # Full Playwright UI suite
make backtest-generate   # Generate 4,032-case matrix catalog (CSV/JSON/HTML)
make backtest-preview    # Preview valid (2,037) vs negative (1,995) counts
```

## Safety Guarantees
- **Paper & Mocked by Default:** All ordinary suites run against isolated test databases and mocked exchange/AI services.
- **No Real Orders:** Outbound live Delta Exchange write requests are blocked by default.
- **On-Demand Exhaustive Matrix:** `make backtest-exhaustive CONFIRM=1` requires explicit opt-in and never runs on PRs, builds, or deployments.
