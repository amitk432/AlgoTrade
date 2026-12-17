# Test Strategy — Delta Research Automation Ecosystem

## 1. Guiding Principles
- **Fail-Closed Trading Safety:** Ordinary automation runs with `BLOCK_LIVE_EXCHANGE=true`, `ALLOW_LIVE_ORDERS=false`, paper execution, and mocked Delta Exchange / NVIDIA NIM integrations.
- **Independent Financial Oracles:** Expected P&L, UPNL, Sharpe, drawdown, SL/TP thresholds, and trailing protection floors are computed in `shared/financial-oracles/oracle.py` without importing production math modules.
- **Separation of Fast CI vs Exhaustive Matrix:** PR/Main CI runs Smoke, Sanity, Contract, Security, Financial, and Bounded Matrix Smoke (`< 2 min`). The 4,032-case full-history matrix runs only via explicit opt-in (`CONFIRM=1` / `workflow_dispatch`).

## 2. Execution Tiers
1. **Smoke (`smoke`):** Health, auth, dashboard summary, mocked portfolio, matrix generator count (`4,032`), UI login/shell render.
2. **Functional & Regression (`functional`, `regression`):** All 15 React route declarations, all 86 OpenAPI operations, positive/negative/boundary tests, DB persistence, cross-user isolation.
3. **Financial & Data Integrity (`financial_accuracy`, `historical_fidelity`):** Realizable exit pricing (`best_bid`/`best_ask`), trailing SL monotonic floor, Algo `% Entry`/`Points`, DuckDB read-only integrity.
4. **Specialized (`security`, `accessibility`, `responsive`, `performance`, `cross_browser`):** Auth bypass/IDOR/XSS/SQLi checks, WCAG 2.2 AA via Axe-core, 8 viewports (`375px`–`1920px`), Locust load workloads.
5. **Backtest Matrix (`backtest_matrix`, `backtest_exhaustive`):** `24 × 24 × 7 = 4,032` raw cases (`1,932` valid + `2,100` negative) over frozen `2020-02-04`..`2026-11-28`.
