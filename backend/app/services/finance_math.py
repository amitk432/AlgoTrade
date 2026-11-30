"""Centralized financial calculation helpers for Delta Research.

All option valuation, currency conversion, and portfolio Greek aggregation
formulas live here so backtesting, algo trading, and live portfolio views
share identical definitions and rounding rules.
"""

from __future__ import annotations

INR_PER_USD = 85.0
DEFAULT_BTC_OPTION_CONTRACT_VALUE = 0.001


def num(val: object, default: float = 0.0) -> float:
    """Safely parse a numeric value, returning `default` when missing or non-numeric."""
    if val is None or val == "":
        return default
    try:
        return float(val)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default


def to_usd(amount: float, asset_symbol: str) -> float:
    """Convert an exchange-reported amount in `asset_symbol` (USD/INR) to USD."""
    sym = (asset_symbol or "USD").upper()
    if sym == "INR":
        return amount / INR_PER_USD
    return amount


def is_option(contract_type: str | None, symbol: str = "") -> bool:
    """Return True if the instrument is a call or put option contract."""
    ct = (contract_type or "").lower()
    return "option" in ct or symbol.startswith(("C-", "P-"))


def mark_pnl(
    entry_price: float,
    exit_price: float,
    size: float,
    contract_value: float = DEFAULT_BTC_OPTION_CONTRACT_VALUE,
) -> float:
    """Compute option/contract P&L in settlement currency: round((exit - entry) * size * contract_value, 4)."""
    return round((exit_price - entry_price) * size * contract_value, 4)


def option_exit_price(size: float, mark_price: float, quotes: dict | None) -> float:
    """Return realizable exit price matching Delta Exchange India UI.

    Long positions (`size > 0`) value exit at `best_bid`; short positions (`size < 0`)
    value exit at `best_ask`, falling back to `mark_price` when quotes are absent.
    """
    q = quotes or {}
    if size > 0:
        bid = num(q.get("best_bid"))
        return bid if bid > 0 else mark_price
    ask = num(q.get("best_ask"))
    return ask if ask > 0 else mark_price


def aggregate_greeks(positions: list[dict]) -> dict[str, float]:
    """Sum net Delta, Gamma, Theta, and Vega across enriched position dicts."""
    totals = {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
    for pos in positions:
        g = pos.get("greeks") or {}
        totals["delta"] += num(g.get("delta"))
        totals["gamma"] += num(g.get("gamma"))
        totals["theta"] += num(g.get("theta"))
        totals["vega"] += num(g.get("vega"))
    return {k: round(v, 4) for k, v in totals.items()}
