"""Performance metrics from a BacktestResult. Formulas: docs/gold/FINANCIAL_FORMULAS.md.

Ratios use DAILY equity returns (calendar days, the perpetual trades 24/7) annualised with sqrt(365); a ratio is
None when there are fewer than 20 daily returns or zero dispersion, instead of a meaningless number.
"""

from __future__ import annotations

import math
from itertools import pairwise
from statistics import fmean, pstdev

from app.gold.engine import BacktestResult

MIN_DAYS_FOR_RATIOS = 20


def _r(x: float | None, nd: int = 4) -> float | None:
    return None if x is None or not math.isfinite(x) else round(x, nd)


def max_drawdown(values: list[float]) -> tuple[float, int]:
    """(max drawdown as a fraction of the running peak, longest underwater stretch in samples)."""
    peak, mdd, under, longest = -math.inf, 0.0, 0, 0
    for v in values:
        if v >= peak:
            peak, under = v, 0
        else:
            under += 1
            longest = max(longest, under)
            if peak > 0:
                mdd = max(mdd, (peak - v) / peak)
    return mdd, longest


def daily_returns(res: BacktestResult) -> list[float]:
    eq = [res.capital] + [v for _, v in res.daily_equity]
    return [(b / a - 1) if a > 0 else 0.0 for a, b in pairwise(eq)]


def summarize(res: BacktestResult) -> dict:
    trades = res.trades
    nets = [float(t.net) for t in trades]
    wins = [x for x in nets if x > 0]
    losses = [x for x in nets if x <= 0]
    rets = daily_returns(res)
    days = len(rets)
    final = res.final_equity
    total_ret = final / res.capital - 1 if res.capital else 0.0
    sharpe = sortino = cagr = None
    if days >= MIN_DAYS_FOR_RATIOS:
        sd = pstdev(rets)
        mu = fmean(rets)
        sharpe = mu / sd * math.sqrt(365) if sd > 0 else None
        downside = math.sqrt(fmean([min(r, 0) ** 2 for r in rets]))
        sortino = mu / downside * math.sqrt(365) if downside > 0 else None
        cagr = (final / res.capital) ** (365 / days) - 1 if final > 0 else -1.0
    curve = [res.capital] + [v for _, v in res.equity_curve] + [final]
    mdd, under_h = max_drawdown(curve)
    gross_win, gross_loss = sum(wins), -sum(losses)
    return {
        "trades": len(trades),
        "net_pnl_usd": _r(final - res.capital, 2),
        "total_return_pct": _r(total_ret * 100, 3),
        "cagr_pct": _r(cagr * 100 if cagr is not None else None, 2),
        "sharpe": _r(sharpe, 3),
        "sortino": _r(sortino, 3),
        "max_drawdown_pct": _r(mdd * 100, 3),
        "calmar": _r(cagr / mdd if cagr is not None and mdd > 0 else None, 3),
        "longest_underwater_hours": under_h,
        "win_rate_pct": _r(len(wins) / len(trades) * 100 if trades else None, 2),
        "profit_factor": _r(gross_win / gross_loss if gross_loss > 0 else None, 3),
        "expectancy_usd": _r(fmean(nets) if nets else None, 4),
        "avg_win_usd": _r(fmean(wins) if wins else None, 4),
        "avg_loss_usd": _r(fmean(losses) if losses else None, 4),
        "fees_usd": _r(sum(float(t.fees) for t in trades), 4),
        "funding_usd": _r(sum(float(t.funding) for t in trades), 4),
        "gross_pnl_usd": _r(sum(float(t.gross) for t in trades), 4),
        "exposure_pct": _r(res.exposure_minutes / res.total_minutes * 100 if res.total_minutes else None, 2),
        "avg_bars_held": _r(fmean([t.bars_held for t in trades]) if trades else None, 2),
        "ambiguous_exits": res.ambiguous,
        "liquidations": res.liquidations,
        "days": days,
        "daily_returns_mean": _r(fmean(rets) if rets else None, 6),
        "daily_returns_std": _r(pstdev(rets) if len(rets) > 1 else None, 6),
        "exit_reasons": _count(t.reason for t in trades),
        "skips": dict(res.skips),
        "warnings": list(res.warnings),
        "fidelity": res.fidelity,
        "engine": res.engine,
    }


def _count(items) -> dict[str, int]:
    out: dict[str, int] = {}
    for k in items:
        out[k] = out.get(k, 0) + 1
    return out


TREND_ADX = 25.0


def regime_breakdown(trades, daily_bars) -> list[dict]:
    """Per-regime trade stats. Each trade is labelled from the last daily bar *completed* before its entry:
    trend = ADX(14) >= 25 ("trending") else "ranging"; volatility = ATR(14)/close above the sample median
    ("high vol") else "low vol". Descriptive only: the median uses the whole window, so labels are not a signal."""
    from app.gold.bars import asof_index
    from app.gold.indicators import adx, atr

    hi, lo, cl = [b.high for b in daily_bars], [b.low for b in daily_bars], [b.close for b in daily_bars]
    adx_s = adx(hi, lo, cl, 14)[2]
    atrp = [a / c if a is not None and c else None for a, c in zip(atr(hi, lo, cl, 14), cl, strict=True)]
    known = sorted(x for x in atrp if x is not None)
    med = known[len(known) // 2] if known else None
    groups: dict[str, list[float]] = {}
    for t in trades:
        i = asof_index(daily_bars, t.entry_time)
        if i < 0 or adx_s[i] is None or atrp[i] is None or med is None:
            label = "Unclassified (warm-up)"
        else:
            label = f"{'Trending' if adx_s[i] >= TREND_ADX else 'Ranging'} · {'high' if atrp[i] > med else 'low'} vol"
        groups.setdefault(label, []).append(float(t.net))
    return [
        {"regime": k, "trades": len(v), "win_rate_pct": _r(sum(x > 0 for x in v) / len(v) * 100, 2),
         "net_pnl_usd": _r(sum(v), 2), "avg_net_usd": _r(fmean(v), 4)}
        for k, v in sorted(groups.items())
    ]
