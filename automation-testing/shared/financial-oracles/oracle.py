"""Independent Financial Calculation Oracle for Delta Research.

This module intentionally does NOT import any production calculation module
(`finance_math.py`, `btc_straddle.py`, `portfolio_services.py`, `algo_engine.py`).
All formulas are implemented from first principles against PRD.md & Delta Exchange India specs.
"""

from __future__ import annotations

from decimal import Decimal
from math import sqrt

BTC_OPTION_CONTRACT_VALUE = 0.001
INR_PER_USD = 85.0


def oracle_option_exit_price(side: str, mark_price: float, best_bid: float | None, best_ask: float | None) -> float:
    if side.lower() == "long":
        return float(best_bid) if best_bid and best_bid > 0 else float(mark_price)
    return float(best_ask) if best_ask and best_ask > 0 else float(mark_price)


def oracle_option_upnl_usd(
    side: str,
    size: float,
    entry_price: float,
    exit_price: float,
    contract_value: float = BTC_OPTION_CONTRACT_VALUE,
) -> float:
    signed = abs(size) if side.lower() == "long" else -abs(size)
    return round((exit_price - entry_price) * signed * contract_value, 4)


def oracle_straddle_threshold_points(entry_credit: float, unit: str, value: float) -> float:
    if unit == "percent":
        return round(entry_credit * (value / 100.0), 4)
    return round(value, 4)


def oracle_algo_sl_tp_usd(
    unit: str,
    value: float,
    legs: list[tuple[float, float]],
    lots_fallback: float = 100.0,
) -> float:
    if unit == "percent":
        if not legs:
            return value
        return round(sum((ep * (value / 100.0)) * (lots or lots_fallback) * BTC_OPTION_CONTRACT_VALUE for ep, lots in legs), 4)
    if unit == "points":
        avg_lots = sum(lots or lots_fallback for _, lots in legs) / len(legs) if legs else lots_fallback
        return round(value * avg_lots * BTC_OPTION_CONTRACT_VALUE, 4)
    return round(value, 4)


def oracle_trailing_floor_usd(
    *,
    trailing_enabled: bool,
    activate_usd: float,
    breakeven_profit_usd: float,
    trail_offset_usd: float,
    peak_pnl_usd: float,
    prev_floor_usd: float | None,
) -> float | None:
    if not trailing_enabled or peak_pnl_usd < activate_usd:
        return prev_floor_usd
    candidates = [breakeven_profit_usd, peak_pnl_usd - trail_offset_usd]
    if prev_floor_usd is not None:
        candidates.append(prev_floor_usd)
    return round(max(candidates), 4)


def oracle_portfolio_metrics(pnls: list[float], initial_capital: float) -> dict[str, float]:
    if not pnls:
        return {
            "net_pnl": 0.0,
            "roi_pct": 0.0,
            "win_rate_pct": 0.0,
            "profit_factor": 0.0,
            "max_drawdown_pct": 0.0,
            "sharpe_ratio": 0.0,
        }
    net = sum(pnls)
    wins = [p for p in pnls if p > 0]
    losses = [abs(p) for p in pnls if p < 0]
    win_rate = (len(wins) / len(pnls)) * 100.0
    pf = (sum(wins) / sum(losses)) if losses else (float("inf") if wins else 0.0)

    eq = initial_capital
    peak = initial_capital
    max_dd = 0.0
    for p in pnls:
        eq += p
        if eq > peak:
            peak = eq
        if peak > 0:
            dd = ((peak - eq) / peak) * 100.0
            if dd > max_dd:
                max_dd = dd

    mean = net / len(pnls)
    var = sum((p - mean) ** 2 for p in pnls) / max(1, len(pnls) - 1)
    std = sqrt(var) if var > 0 else 0.0
    sharpe = (mean / std) * sqrt(252) if std > 0 else 0.0

    return {
        "net_pnl": round(net, 2),
        "roi_pct": round((net / initial_capital) * 100.0, 2) if initial_capital > 0 else 0.0,
        "win_rate_pct": round(win_rate, 2),
        "profit_factor": round(pf, 2) if pf != float("inf") else 9999.99,
        "max_drawdown_pct": round(max_dd, 2),
        "sharpe_ratio": round(sharpe, 2),
    }


def decimal_option_fee(spot: Decimal, premium: Decimal, rate: Decimal = Decimal("0.0001")) -> Decimal:
    """Independent fee per unit of underlying, including the approved tax."""
    premium_ceiling = max(premium, Decimal(0)) * Decimal("0.035")
    charge = premium_ceiling if spot <= 0 else min(premium_ceiling, spot * rate)
    return charge + charge * Decimal("0.18")
