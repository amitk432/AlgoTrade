"""Centralized financial calculation helpers for Delta Research.

All option valuation, currency conversion, and portfolio Greek aggregation
formulas live here so backtesting, algo trading, and live portfolio views
share identical definitions and rounding rules.
"""

from __future__ import annotations

INR_PER_USD = 85.0
DEFAULT_BTC_OPTION_CONTRACT_VALUE = 0.001

# Delta Exchange India fees (delta.exchange/fees): option fee = rate x underlying notional, capped at
# a share of premium; 18% GST on top of every trading fee; open contracts pay the taker fee at settlement.
# Rates match Delta's live product specs for BTC/ETH/XAUT options (api.india.delta.exchange/v2/products,
# checked 2026-12-10): maker = taker_commission_rate = 0.0001, product_specs.premium_commission_rate = 0.035.
# These are fallbacks: a position's own product.taker_commission_rate wins when Delta returns it.
GST_ON_FEES = 0.18
OPTION_FEE_PREMIUM_CAP = 0.035
DEFAULT_OPTION_TAKER_FEE_RATE = 0.0001
DEFAULT_FUTURES_TAKER_FEE_RATE = 0.0005


def option_fee_per_btc(spot: float, premium: float, rate: float = DEFAULT_OPTION_TAKER_FEE_RATE) -> float:
    """One option fill's fee incl. GST, per 1 BTC of contracts.

    Unknown spot charges the premium cap (the most it can be), never a made-up spot.
    """
    if premium <= 0:
        return 0.0
    cap = premium * OPTION_FEE_PREMIUM_CAP
    fee = cap if spot <= 0 else min(spot * rate, cap)
    return fee * (1 + GST_ON_FEES)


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


def book_exit_price(size: float, book: dict | None) -> float | None:
    """VWAP to close `size` contracts against an L2 book (shorts buy the asks, longs sell the bids).

    Depth beyond the book is priced at the worst visible level, so thin books read conservatively.
    """
    levels = ((book or {}).get("sell") if size < 0 else (book or {}).get("buy")) or []
    remaining = abs(size)
    cost = 0.0
    price = None
    for level in levels:
        price = num(level.get("price") if level.get("price") is not None else level.get("limit_price"))
        take = min(remaining, num(level.get("size")))
        cost += take * price
        remaining -= take
        if remaining <= 0:
            break
    if price is None or abs(size) == 0:
        return None
    cost += remaining * price
    return cost / abs(size)
