# BTC ATM Short Straddle Optimization & Strategy Discovery

Isolated local quantitative research workspace for Delta Research (`algo-trading-platform`).

## Directory Layout
- `config/` — Fixed strategy rules, parameter grids, and PC resource limits.
- `scripts/` — Read-only DuckDB audit (`audit_data.py`), authoritative baseline benchmark (`benchmark.py`), cached causal path engine (`path_engine.py`), resumable Phases 1–7 optimizer (`run_optimization.py`), Phase 8 OOS/walk-forward/regime/cost/Monte Carlo validator (`validate_results.py`), and Phase 9 Excel/chart/HTML/MD report generator (`generate_reports.py`).
- `state/` — Checkpoints (`checkpoints/*.parquet`), cached causal paths (`paths_cache/`), invalid time pairs, and `run_manifest.json`.
- `results/` — Complete scenario catalog (`all_scenarios_scored.parquet`, `all_scenarios.csv.gz`), trade ledgers, equity curves, and validation tables.
- `reports/` — `BTC_Straddle_Optimization_Master_Report.xlsx`, `BTC_Straddle_Research_Report.html`, `BTC_Straddle_Research_Report.md`, `recommended_strategies.json`.

## Reproducible Local Commands
```bash
# 1. Audit DuckDB archives (read-only)
research/btc_straddle_optimization/.venv/bin/python research/btc_straddle_optimization/scripts/audit_data.py

# 2. Run authoritative baseline benchmark
DATABASE_URL="sqlite+aiosqlite:///:memory:" API_TOKEN="local-research" BACKTEST_DATA_SOURCE="local" OPTIONS_CACHE_DIR="/tmp/research_tick_cache" \
  research/btc_straddle_optimization/.venv/bin/python research/btc_straddle_optimization/scripts/benchmark.py

# 3. Run / resume Phases 1-7 optimization (uses checkpoints automatically)
research/btc_straddle_optimization/.venv/bin/python -u research/btc_straddle_optimization/scripts/run_optimization.py

# 4. Run Phase 8 validation (OOS, Walk-Forward, Regimes, Cost Stress, Monte Carlo, Margin)
research/btc_straddle_optimization/.venv/bin/python -u research/btc_straddle_optimization/scripts/validate_results.py

# 5. Regenerate Excel workbook, charts, HTML & Markdown reports
research/btc_straddle_optimization/.venv/bin/python -u research/btc_straddle_optimization/scripts/generate_reports.py
```
