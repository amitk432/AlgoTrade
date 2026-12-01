# Backtest Parameter Inventory (Verified Against Source Code)

**Source:** `backend/app/strategies/btc_atm_straddle.py` & `backend/app/schemas/backtest_schemas.py`

## 1. Primary 4,032-Case Matrix (`StraddleSummaryRequest`)
- **Varying Parameters:**
  - `entry_time`: `00:00` .. `23:00` (`24` hourly IST slots)
  - `exit_time`: `00:00` .. `23:00` (`24` hourly IST slots)
  - `weekdays`: Individual single-day lists `[0]`, `[1]`, `[2]`, `[3]`, `[4]`, `[5]`, `[6]` (`7` configs)
  - Total raw cases: `24 × 24 × 7 = 4,032`
- **Fixed Parameters (Application Defaults):**
  - `start_date`: `2020-02-04` (resolved from `straddle_dates()`)
  - `end_date`: `2026-11-28` (resolved from `straddle_dates()`)
  - `lot_size`: `100`
  - `initial_capital_usd`: `100` (via `StraddleRules` / `PremiumPoints`)
  - `stop_loss`: `{"unit": "percent", "value": 50}`
  - `take_profit`: `{"unit": "percent", "value": 50}`
  - `max_exit_usd`: `25` (`DEFAULT_MAX_EXIT_USD`)
  - `fee_bps`: `0`
  - `slippage_points`: `0`
  - `rebalance_on_imbalance`: `false`

## 2. Exact Business Rule Classification (`StraddleHours.validate_hours`, `EXPIRY = 17:30 IST`)
- **When `entry_time < 17:30` (`00:00`–`17:00`, 18 slots):**
  - Valid iff `entry_time < exit_time <= 17:30` → `153` valid / weekday (`270` invalid / weekday).
- **When `entry_time >= 17:30` (`18:00`–`23:00`, 6 slots):**
  - Valid iff `exit_time > entry_time` (`19:00`–`23:00` same evening) OR `exit_time <= 17:30` (`00:00`–`17:00` next day) → `123` valid / weekday (`21` invalid / weekday).
- **Totals across 7 weekdays:**
  - **Valid backtest cases:** `276 × 7 = 1,932`
  - **Invalid (negative validation) cases:** `300 × 7 = 2,100`
  - **Raw total:** `1,932 + 2,100 = 4,032`
