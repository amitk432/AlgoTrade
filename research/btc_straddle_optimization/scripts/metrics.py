"""Comprehensive quantitative metrics, chronological splits, and composite scoring."""
from __future__ import annotations

import math
from collections import defaultdict
from datetime import date

import numpy as np

# Fixed chronological 60% / 20% / 20% partition over 2020-02-04 .. 2026-11-28 (2,489 days)
TRAIN_END = date(2024, 3, 8)
VAL_START = date(2024, 3, 9)
VAL_END = date(2025, 7, 18)
OOS_START = date(2025, 7, 19)

INITIAL_CAPITAL = 100.0


def compute_metrics(
    pnls_usd: list[float],
    dates: list[date],
    *,
    exit_counts: dict[str, int] | None = None,
    sources: dict[str, int] | None = None,
    total_fees_usd: float = 0.0,
    total_slip_usd: float = 0.0,
    be_activations: int = 0,
    trail_activations: int = 0,
    avg_mfe_usd: float = 0.0,
    avg_mae_usd: float = 0.0,
    initial_capital: float = INITIAL_CAPITAL,
) -> dict:
    n = len(pnls_usd)
    if n == 0:
        return {"total_trades": 0, "net_pnl_usd": 0.0, "roi_pct": 0.0}

    arr = np.asarray(pnls_usd, dtype=np.float64)
    wins_arr = arr[arr > 0]
    losses_arr = arr[arr < 0]
    be_count = int(np.sum(arr == 0))
    wins = int(wins_arr.size)
    losses = int(losses_arr.size)

    gross_profit = float(np.sum(wins_arr)) if wins else 0.0
    gross_loss = float(np.sum(np.abs(losses_arr))) if losses else 0.0
    net_pnl = float(np.sum(arr))
    gross_pnl = net_pnl + total_fees_usd + total_slip_usd
    roi_pct = (net_pnl / initial_capital) * 100.0

    profit_factor = (gross_profit / gross_loss) if gross_loss > 0 else (99.99 if gross_profit > 0 else 0.0)
    win_rate = (wins / n) * 100.0
    avg_trade = net_pnl / n
    median_trade = float(np.median(arr))
    avg_win = float(np.mean(wins_arr)) if wins else 0.0
    avg_loss = float(np.mean(losses_arr)) if losses else 0.0
    payoff_ratio = (avg_win / abs(avg_loss)) if avg_loss < 0 else (99.99 if avg_win > 0 else 0.0)

    # Consecutive wins/losses
    max_cw = max_cl = cw = cl = 0
    for p in pnls_usd:
        if p > 0:
            cw += 1
            cl = 0
            if cw > max_cw:
                max_cw = cw
        elif p < 0:
            cl += 1
            cw = 0
            if cl > max_cl:
                max_cl = cl
        else:
            cw = cl = 0

    # Equity curve & drawdown (fixed-capital $100 base + cumulative PnL)
    equity = initial_capital + np.cumsum(arr)
    running_peak = np.maximum(initial_capital, np.maximum.accumulate(equity))
    dd_usd_arr = running_peak - equity
    max_dd_usd = float(np.max(dd_usd_arr))
    max_dd_pct = float(np.max(dd_usd_arr / np.maximum(running_peak, 1.0)) * 100.0)
    avg_dd_usd = float(np.mean(dd_usd_arr))
    underwater_pct = float(np.mean(dd_usd_arr > 0) * 100.0)
    depletion_events = int(np.sum(equity <= 0))

    # Max DD duration in trades/days
    max_dd_dur = cur_dur = 0
    for d in dd_usd_arr:
        if d > 0:
            cur_dur += 1
            if cur_dur > max_dd_dur:
                max_dd_dur = cur_dur
        else:
            cur_dur = 0

    # Daily / Monthly / Quarterly / Yearly aggregation
    daily_pnl: dict[date, float] = defaultdict(float)
    monthly_pnl: dict[tuple[int, int], float] = defaultdict(float)
    quarterly_pnl: dict[tuple[int, int], float] = defaultdict(float)
    yearly_pnl: dict[int, float] = defaultdict(float)
    for d, p in zip(dates, pnls_usd):
        daily_pnl[d] += p
        monthly_pnl[(d.year, d.month)] += p
        quarterly_pnl[(d.year, (d.month - 1) // 3 + 1)] += p
        yearly_pnl[d.year] += p

    d_vals = np.asarray(list(daily_pnl.values()), dtype=np.float64)
    m_vals = np.asarray(list(monthly_pnl.values()), dtype=np.float64)
    q_vals = np.asarray(list(quarterly_pnl.values()), dtype=np.float64)
    y_vals = np.asarray(list(yearly_pnl.values()), dtype=np.float64)

    # Annualized Sharpe & Sortino on daily returns relative to initial_capital (365 trading days/yr for crypto)
    d_ret = d_vals / initial_capital
    mean_d = float(np.mean(d_ret))
    std_d = float(np.std(d_ret, ddof=1)) if len(d_ret) > 1 else 0.0
    sharpe = (mean_d / std_d) * math.sqrt(365.0) if std_d > 1e-6 else (10.0 if mean_d > 0 else 0.0)
    sharpe = max(-15.0, min(15.0, sharpe))
    down_d = d_ret[d_ret < 0]
    down_std = float(np.sqrt(np.mean(down_d**2))) if len(down_d) > 0 else 0.0
    sortino = (mean_d / down_std) * math.sqrt(365.0) if down_std > 1e-6 else (15.0 if mean_d > 0 else 0.0)
    sortino = max(-15.0, min(15.0, sortino))
    recovery_factor = (net_pnl / max_dd_usd) if max_dd_usd > 0 else (99.99 if net_pnl > 0 else 0.0)

    # VaR / CVaR (95% daily)
    var_95 = float(np.percentile(d_vals, 5)) if len(d_vals) else 0.0
    tail = d_vals[d_vals <= var_95]
    cvar_95 = float(np.mean(tail)) if len(tail) else var_95

    # Risk of ruin estimate (classic gambler's ruin approximation on capital=100)
    if avg_trade > 0 and std_d > 0:
        z = (avg_trade / (float(np.std(arr, ddof=1)) + 1e-9))
        ror_est = min(100.0, round(math.exp(-2.0 * z * (initial_capital / max(abs(avg_loss), 1.0))) * 100.0, 2))
    else:
        ror_est = 100.0 if net_pnl <= 0 else 0.0

    # Consistency
    prof_days_pct = float(np.mean(d_vals > 0) * 100.0) if len(d_vals) else 0.0
    prof_months_pct = float(np.mean(m_vals > 0) * 100.0) if len(m_vals) else 0.0
    prof_quarters_pct = float(np.mean(q_vals > 0) * 100.0) if len(q_vals) else 0.0
    prof_years_pct = float(np.mean(y_vals > 0) * 100.0) if len(y_vals) else 0.0
    avg_monthly = float(np.mean(m_vals)) if len(m_vals) else 0.0
    med_monthly = float(np.median(m_vals)) if len(m_vals) else 0.0
    std_monthly = float(np.std(m_vals, ddof=1)) if len(m_vals) > 1 else 0.0

    # Stability score: R^2 of cumulative equity vs linear trend
    if n > 2:
        x = np.arange(n, dtype=np.float64)
        corr = np.corrcoef(x, equity)[0, 1]
        stability = float(max(0.0, corr) ** 2) if not np.isnan(corr) else 0.0
    else:
        stability = 0.0

    ex = exit_counts or {}
    src = sources or {}
    return {
        "total_trades": n,
        "wins": wins,
        "losses": losses,
        "breakeven_trades": be_count,
        "win_rate_pct": round(win_rate, 2),
        "gross_profit_usd": round(gross_profit, 2),
        "gross_loss_usd": round(gross_loss, 2),
        "gross_pnl_usd": round(gross_pnl, 2),
        "net_pnl_usd": round(net_pnl, 2),
        "roi_pct": round(roi_pct, 2),
        "total_fees_usd": round(total_fees_usd, 2),
        "total_slip_usd": round(total_slip_usd, 2),
        "profit_factor": round(profit_factor, 3),
        "avg_trade_usd": round(avg_trade, 3),
        "median_trade_usd": round(median_trade, 3),
        "avg_win_usd": round(avg_win, 2),
        "avg_loss_usd": round(avg_loss, 2),
        "largest_win_usd": round(float(np.max(arr)), 2),
        "largest_loss_usd": round(float(np.min(arr)), 2),
        "payoff_ratio": round(payoff_ratio, 3),
        "max_consec_wins": max_cw,
        "max_consec_losses": max_cl,
        "max_drawdown_usd": round(max_dd_usd, 2),
        "max_drawdown_pct": round(max_dd_pct, 2),
        "avg_drawdown_usd": round(avg_dd_usd, 2),
        "max_dd_duration_trades": max_dd_dur,
        "time_underwater_pct": round(underwater_pct, 2),
        "sharpe_ratio": round(sharpe, 3),
        "sortino_ratio": round(sortino, 3),
        "recovery_factor": round(recovery_factor, 2),
        "var_95_usd": round(var_95, 2),
        "cvar_95_usd": round(cvar_95, 2),
        "worst_day_usd": round(float(np.min(d_vals)), 2),
        "worst_month_usd": round(float(np.min(m_vals)), 2) if len(m_vals) else 0.0,
        "best_month_usd": round(float(np.max(m_vals)), 2) if len(m_vals) else 0.0,
        "worst_year_usd": round(float(np.min(y_vals)), 2) if len(y_vals) else 0.0,
        "depletion_events": depletion_events,
        "risk_of_ruin_pct": ror_est,
        "profitable_days_pct": round(prof_days_pct, 2),
        "profitable_months_pct": round(prof_months_pct, 2),
        "profitable_quarters_pct": round(prof_quarters_pct, 2),
        "profitable_years_pct": round(prof_years_pct, 2),
        "avg_monthly_pnl_usd": round(avg_monthly, 2),
        "median_monthly_pnl_usd": round(med_monthly, 2),
        "monthly_pnl_std_usd": round(std_monthly, 2),
        "stability_r2": round(stability, 4),
        "sl_exits": ex.get("stop_loss", 0),
        "tp_exits": ex.get("take_profit", 0),
        "be_exits": ex.get("breakeven_stop", 0),
        "trail_exits": ex.get("trailing_stop_loss", 0),
        "sched_exits": ex.get("scheduled_exit", 0),
        "be_activations": be_activations,
        "trail_activations": trail_activations,
        "avg_mfe_usd": avg_mfe_usd,
        "avg_mae_usd": avg_mae_usd,
        "deribit_trades": src.get("deribit_ticks", 0),
        "delta_tick_trades": src.get("ticks", 0),
        "delta_hybrid_trades": src.get("hybrid", 0),
    }


def split_metrics(pnls_usd: list[float], dates: list[date]) -> dict[str, dict]:
    train_p, train_d = [], []
    val_p, val_d = [], []
    oos_p, oos_d = [], []
    delta_p, delta_d = [], []
    for p, d in zip(pnls_usd, dates):
        if d <= TRAIN_END:
            train_p.append(p)
            train_d.append(d)
        elif d <= VAL_END:
            val_p.append(p)
            val_d.append(d)
        else:
            oos_p.append(p)
            oos_d.append(d)
        if d >= date(2024, 4, 1):
            delta_p.append(p)
            delta_d.append(d)
    return {
        "train": compute_metrics(train_p, train_d),
        "validation": compute_metrics(val_p, val_d),
        "oos": compute_metrics(oos_p, oos_d),
        "delta_era": compute_metrics(delta_p, delta_d),
    }
