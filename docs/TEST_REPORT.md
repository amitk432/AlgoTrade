# Test & Verification Report — Delta Research

**Date:** 2026-12-01  
**Environment:** Local macOS host (`backend/.venv` Python 3.13 + Node 22 / Vite 6.4.6) & Docker Compose (`backend`, `worker`, `frontend`, `redis`).

## 1. Backend Verification
- **`ruff check .`:** Passed (`All checks passed!`, `0` lint errors).
- **`pytest -q --no-header`:** **`72 passed, 0 failed`** in `2.33s`:
  - `tests/unit/test_finance_and_protection.py`: `option_exit_price`, `mark_pnl`, `to_usd`, `aggregate_greeks`, hard-loss trigger, trailing SL activation, monotonic locked floor, breakeven profit lock, and partial closure retry preservation.
  - `tests/unit/test_option_buying.py`: `OptionBuyingRequest` validation, Sunday–Saturday weekday filtering, `20x+` breakout detection, and 1m BTC spot movement + reason generation.
  - `tests/unit/test_algo_sl_tp.py`: `resolve_algo_sl_tp_usd` verification for `percent` (`600 + 400 = 1,000 pts` at `50%` and `100` lots = `$50.00`), `points`, and `usd` modes.
  - `tests/integration/test_auth_profile_portfolio.py` and existing backtest/algo suites.

## 2. Frontend Verification
- **`npx tsc --noEmit`:** Passed (`0` TypeScript errors).
- **`npm run build`:** Passed in `1.51s` (`588` modules, route-level lazy chunks).

## 3. Live & Safety Boundaries
- **No Real Orders / Liquidations:** All exchange and protection tests use deterministic fixtures and mocked exchange clients; no real orders or live portfolio liquidations were executed during testing.
- **Production Health:** Verified `HTTP/2 200` on `https://algotradedelta.duckdns.org` and `HTTP 200` on `http://127.0.0.1:8000/health` and `http://localhost:8080`.
