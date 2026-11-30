# Financial Calculations Reference — Delta Research

Centralized definitions implemented in `backend/app/services/finance_math.py` and `frontend/src/utils/finance.ts`.

## 1. Option Unrealized P&L (Delta Exchange India Parity)
- **Contract Value:** `0.001` BTC per contract (`DEFAULT_BTC_OPTION_CONTRACT_VALUE`), overridden by instrument `product.contract_value` when present.
- **Exit Valuation Price (`option_exit_price`):**
  - **Long (`size > 0`):** `best_bid` from live ticker quotes (falls back to `mark_price` if `best_bid <= 0`).
  - **Short (`size < 0`):** `best_ask` from live ticker quotes (falls back to `mark_price` if `best_ask <= 0`).
- **Formula (`mark_pnl`):**
  `unrealized_pnl = round((exit_price - entry_price) * signed_size * contract_value, 4)`
- **Currency Conversion (`to_usd`):** Amounts settled in `INR` are divided by `INR_PER_USD = 85.0`.

## 2. Portfolio Protection & Trailing Stop-Loss
- **Combined Unrealized P&L:** `total_upnl = round(sum(p.unrealized_pnl_usd for p in positions), 4)`
- **Hard Combined Loss Trigger:** Fires when `total_upnl <= -max_loss_usd` (if `max_loss_usd > 0`).
- **Trailing Stop-Loss & Breakeven Profit Lock:**
  - Activates once `total_upnl >= activation_profit_usd` (or `prev_peak >= activation_profit_usd`).
  - `peak_pnl_usd = max(prev_peak or total_upnl, total_upnl)`
  - `locked_floor_usd = max(breakeven_profit_usd, peak_pnl_usd - trail_offset_usd, prev_floor or breakeven_profit_usd)`
  - Triggers closure when `total_upnl <= locked_floor_usd`.
  - **State Reset:** `peak_pnl_usd` and `locked_floor_usd` reset to `None` only when all open positions are confirmed closed (`len(closed) >= len(positions)`) or when no positions remain open.

## 3. Per-Position SL / TP USD Targets
- For multi-leg portfolios with heterogeneous lot sizes, combined approximate SL/TP USD targets sum per-position:
  `sum(pts_p * p.abs_size * 0.001 for p in positions)`
  where `pts_p = (p.entry_price * pct / 100)` for percentage thresholds or `val` for point thresholds.
- Exchange-native `take_profit_order` (`stop_order_type === "take_profit_order"`) orders are classified as Take Profit orders, never Stop Loss orders.
