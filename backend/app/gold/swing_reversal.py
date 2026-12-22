"""Causal Swing Reversal Probability Engine for Gold (XAUUSD / XAUTUSD) futures.

Combines:
- 8-factor weighted reversal scoring (0-100 heuristic, NOT a probability)
- Market regime classification (trend, sideways, volatility percentile)
- ATR-based triple-barrier labeling (for historical probability & ML evaluation only)
- Historical conditional probability table P(Reversal | Conditions)
- Chronological walk-forward L2-regularized Logistic Regression (with purge gap)
- Calibration reliability bins + Brier score
- Expected Value (EV = P_w * W - P_l * L - C) and trade simulation across 1m / 5m / 15m
- Retracement zone (0.50 / 0.618) entry option
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from app.gold import data as gold_data
from app.gold.bars import aggregate
from app.gold.instruments import _xauusd_spec, load_spec

WEIGHTS = {
    "liquidity_sweep": 20.0,
    "vwap_deviation": 15.0,
    "volume_exhaustion": 15.0,
    "market_structure": 15.0,
    "rsi_divergence": 10.0,
    "atr_extension": 10.0,
    "candle_rejection": 10.0,
    "order_flow_proxy": 5.0,
}

EntryModel = Literal["probability_engine", "weighted_score", "retracement_zones"]


class SwingReversalRequest(BaseModel):
    symbol: str = Field(default="XAUUSD")
    start_date: date
    end_date: date
    timeframes: list[int] = Field(default_factory=lambda: [1, 5, 15], min_length=1, max_length=3)
    capital_usd: float = Field(default=1000.0, gt=0, le=10_000_000)
    lots: float = Field(default=1.0, gt=0, le=1000)
    entry_model: EntryModel = "probability_engine"
    atr_period: int = Field(default=14, ge=5, le=50)
    horizon_bars: int = Field(default=6, ge=2, le=30)
    reversal_atr_mult: float = Field(default=1.5, ge=0.5, le=5.0)
    invalidation_atr_mult: float = Field(default=0.5, ge=0.2, le=3.0)
    score_threshold: float = Field(default=55.0, ge=20.0, le=95.0)
    prob_threshold: float = Field(default=0.45, ge=0.15, le=0.90)
    swing_lookback: int = Field(default=20, ge=5, le=100)
    zero_fee_mt5: bool = True
    fee_multiplier: float = Field(default=1.0, ge=0.0, le=5.0)
    train_ratio: float = Field(default=0.6, ge=0.3, le=0.8)


@dataclass
class Bar:
    ts: int
    o: float
    h: float
    l: float
    c: float
    v: float


def _sigmoid(z: float) -> float:
    if z > 35.0:
        return 1.0
    if z < -35.0:
        return 0.0
    return 1.0 / (1.0 + math.exp(-z))


def _fit_logreg(X: list[list[float]], y: list[int], l2: float = 0.05, epochs: int = 80, lr: float = 0.25) -> list[float]:
    """Pure-Python L2-regularized Logistic Regression (zero heavy deps)."""
    if not X:
        return []
    n = len(X)
    d = len(X[0])
    w = [0.0] * (d + 1)  # last element is bias
    for _ in range(epochs):
        grad = [0.0] * (d + 1)
        for xi, yi in zip(X, y):
            z = w[d]
            for j in range(d):
                z += w[j] * xi[j]
            err = _sigmoid(z) - yi
            for j in range(d):
                grad[j] += err * xi[j]
            grad[d] += err
        inv_n = 1.0 / n
        for j in range(d):
            w[j] -= lr * (grad[j] * inv_n + l2 * w[j])
        w[d] -= lr * (grad[d] * inv_n)
    return w


def _predict_logreg(w: list[float], x: list[float]) -> float:
    if not w:
        return 0.0
    z = w[-1]
    for j in range(len(x)):
        z += w[j] * x[j]
    return _sigmoid(z)


def _compute_atr(bars: list[Bar], period: int) -> list[float]:
    n = len(bars)
    out = [0.0] * n
    if n == 0:
        return out
    tr_sum = 0.0
    for i in range(n):
        b = bars[i]
        prev_c = bars[i - 1].c if i > 0 else b.c
        tr = max(b.h - b.l, abs(b.h - prev_c), abs(b.l - prev_c))
        if i < period:
            tr_sum += tr
            out[i] = tr_sum / (i + 1)
        else:
            out[i] = (out[i - 1] * (period - 1) + tr) / period
    return out


def _compute_rsi(bars: list[Bar], period: int = 14) -> list[float]:
    n = len(bars)
    out = [50.0] * n
    if n <= period:
        return out
    gain = 0.0
    loss = 0.0
    for i in range(1, period + 1):
        diff = bars[i].c - bars[i - 1].c
        if diff >= 0:
            gain += diff
        else:
            loss -= diff
    avg_g = gain / period
    avg_l = loss / period
    out[period] = 100.0 if avg_l == 0 else 100.0 - 100.0 / (1.0 + avg_g / avg_l)
    for i in range(period + 1, n):
        diff = bars[i].c - bars[i - 1].c
        g = diff if diff > 0 else 0.0
        lo = -diff if diff < 0 else 0.0
        avg_g = (avg_g * (period - 1) + g) / period
        avg_l = (avg_l * (period - 1) + lo) / period
        out[i] = 100.0 if avg_l == 0 else 100.0 - 100.0 / (1.0 + avg_g / avg_l)
    return out


def _compute_ema(values: list[float], period: int) -> list[float]:
    if not values:
        return []
    k = 2.0 / (period + 1.0)
    out = [values[0]] * len(values)
    for i in range(1, len(values)):
        out[i] = values[i] * k + out[i - 1] * (1.0 - k)
    return out


def _triple_barrier_labels(
    bars: list[Bar],
    atr: list[float],
    horizon: int,
    rev_mult: float,
    inv_mult: float,
) -> tuple[list[int], list[int]]:
    """Return (bull_labels, bear_labels) using forward ATR triple-barrier strictly for labeling."""
    n = len(bars)
    bull = [0] * n
    bear = [0] * n
    for i in range(n - 1):
        a = atr[i]
        if a <= 0:
            continue
        c = bars[i].c
        b_tp = c + rev_mult * a
        b_sl = c - inv_mult * a
        s_tp = c - rev_mult * a
        s_sl = c + inv_mult * a
        end = min(n, i + 1 + horizon)
        b_done = False
        s_done = False
        for j in range(i + 1, end):
            hj, lj = bars[j].h, bars[j].l
            if not b_done:
                if lj <= b_sl:
                    b_done = True
                elif hj >= b_tp:
                    bull[i] = 1
                    b_done = True
            if not s_done:
                if hj >= s_sl:
                    s_done = True
                elif lj <= s_tp:
                    bear[i] = 1
                    s_done = True
            if b_done and s_done:
                break
    return bull, bear


def _regime_label(ema_fast: float, ema_slow: float, atr_val: float, atr_med: float) -> str:
    if atr_med > 0 and atr_val > atr_med * 1.45:
        return "high_volatility"
    if atr_med > 0 and atr_val < atr_med * 0.65:
        return "low_volatility"
    slope = (ema_fast - ema_slow) / atr_val if atr_val > 0 else 0.0
    if slope > 0.75:
        return "strong_bullish"
    if slope < -0.75:
        return "strong_bearish"
    return "sideways"


def _analyze_timeframe(bars: list[Bar], req: SwingReversalRequest, fee_rate: float, contract_value: float) -> dict:
    n = len(bars)
    warmup = max(req.swing_lookback + 5, req.atr_period + 5, 30)
    if n < warmup + req.horizon_bars + 40:
        return {"error": f"Insufficient bars ({n}) for reliable walk-forward evaluation."}

    atr = _compute_atr(bars, req.atr_period)
    rsi = _compute_rsi(bars, 14)
    closes = [b.c for b in bars]
    ema_fast = _compute_ema(closes, 12)
    ema_slow = _compute_ema(closes, 34)
    bull_y, bear_y = _triple_barrier_labels(bars, atr, req.horizon_bars, req.reversal_atr_mult, req.invalidation_atr_mult)

    # Precompute rolling VWAP (reset per UTC day) and median ATR baseline
    vwap = [0.0] * n
    cur_day = -1
    pv_sum = 0.0
    v_sum = 0.0
    for i, b in enumerate(bars):
        day = b.ts // 86400
        if day != cur_day:
            cur_day = day
            pv_sum = 0.0
            v_sum = 0.0
        vol = b.v if b.v > 0 else 1.0
        tp = (b.h + b.l + b.c) / 3.0
        pv_sum += tp * vol
        v_sum += vol
        vwap[i] = pv_sum / v_sum if v_sum > 0 else b.c

    valid_atrs = sorted(a for a in atr[warmup:] if a > 0)
    atr_med = valid_atrs[len(valid_atrs) // 2] if valid_atrs else 1.0

    # Extract causal features + 0-100 heuristic scores per bar
    features_bull: list[list[float]] = [[0.0] * 8 for _ in range(n)]
    features_bear: list[list[float]] = [[0.0] * 8 for _ in range(n)]
    scores_bull = [0.0] * n
    scores_bear = [0.0] * n
    flags_bull: list[dict[str, bool]] = [{} for _ in range(n)]
    flags_bear: list[dict[str, bool]] = [{} for _ in range(n)]
    regimes = ["sideways"] * n

    vol_win = 20
    look = req.swing_lookback
    for i in range(warmup, n):
        b = bars[i]
        a = atr[i] if atr[i] > 0 else 1e-6
        rng = max(b.h - b.l, 1e-6)
        regimes[i] = _regime_label(ema_fast[i], ema_slow[i], a, atr_med)

        prev_low = min(bars[j].l for j in range(i - look, i))
        prev_high = max(bars[j].h for j in range(i - look, i))
        avg_vol = sum(bars[j].v for j in range(i - vol_win, i)) / vol_win
        rel_vol = (b.v / avg_vol) if avg_vol > 0 and b.v > 0 else 1.0

        vwap_z = (b.c - vwap[i]) / a
        ext_z = (b.c - ema_slow[i]) / a
        lower_wick = (min(b.o, b.c) - b.l) / rng
        upper_wick = (b.h - max(b.o, b.c)) / rng
        close_pos = (b.c - b.l) / rng

        # Bullish swing-low conditions
        b_sweep = b.l < prev_low and b.c > prev_low
        b_vwap = vwap_z <= -1.25
        b_vol = rel_vol >= 1.5
        b_struct = b.l <= prev_low * 1.0005 and b.c > bars[i - 1].h
        b_rsi_div = b.l <= prev_low and rsi[i] > min(rsi[i - look:i]) + 2.0 and rsi[i] < 45.0
        b_ext = ext_z <= -1.5
        b_wick = lower_wick >= 0.45
        b_flow = close_pos >= 0.60

        fb = {
            "liquidity_sweep": b_sweep,
            "vwap_deviation": b_vwap,
            "volume_exhaustion": b_vol,
            "market_structure": b_struct,
            "rsi_divergence": b_rsi_div,
            "atr_extension": b_ext,
            "candle_rejection": b_wick,
            "order_flow_proxy": b_flow,
        }
        flags_bull[i] = fb
        scores_bull[i] = sum(WEIGHTS[k] for k, hit in fb.items() if hit)
        features_bull[i] = [
            1.0 if b_sweep else 0.0,
            min(max(-vwap_z / 2.5, 0.0), 1.5),
            min(max((rel_vol - 1.0) / 1.5, 0.0), 1.5),
            1.0 if b_struct else 0.0,
            1.0 if b_rsi_div else 0.0,
            min(max(-ext_z / 2.5, 0.0), 1.5),
            lower_wick,
            close_pos,
        ]

        # Bearish swing-high conditions
        s_sweep = b.h > prev_high and b.c < prev_high
        s_vwap = vwap_z >= 1.25
        s_vol = rel_vol >= 1.5
        s_struct = b.h >= prev_high * 0.9995 and b.c < bars[i - 1].l
        s_rsi_div = b.h >= prev_high and rsi[i] < max(rsi[i - look:i]) - 2.0 and rsi[i] > 55.0
        s_ext = ext_z >= 1.5
        s_wick = upper_wick >= 0.45
        s_flow = close_pos <= 0.40

        fs = {
            "liquidity_sweep": s_sweep,
            "vwap_deviation": s_vwap,
            "volume_exhaustion": s_vol,
            "market_structure": s_struct,
            "rsi_divergence": s_rsi_div,
            "atr_extension": s_ext,
            "candle_rejection": s_wick,
            "order_flow_proxy": s_flow,
        }
        flags_bear[i] = fs
        scores_bear[i] = sum(WEIGHTS[k] for k, hit in fs.items() if hit)
        features_bear[i] = [
            1.0 if s_sweep else 0.0,
            min(max(vwap_z / 2.5, 0.0), 1.5),
            min(max((rel_vol - 1.0) / 1.5, 0.0), 1.5),
            1.0 if s_struct else 0.0,
            1.0 if s_rsi_div else 0.0,
            min(max(ext_z / 2.5, 0.0), 1.5),
            upper_wick,
            1.0 - close_pos,
        ]

    # Chronological walk-forward split with purge gap = horizon_bars (no label leakage)
    usable_end = n - req.horizon_bars - 1
    split = warmup + int((usable_end - warmup) * req.train_ratio)
    train_end = max(warmup + 10, split - req.horizon_bars)
    test_start = min(usable_end - 10, split)

    X_tr_b = [features_bull[i] for i in range(warmup, train_end)]
    y_tr_b = [bull_y[i] for i in range(warmup, train_end)]
    X_tr_s = [features_bear[i] for i in range(warmup, train_end)]
    y_tr_s = [bear_y[i] for i in range(warmup, train_end)]

    w_bull = _fit_logreg(X_tr_b, y_tr_b)
    w_bear = _fit_logreg(X_tr_s, y_tr_s)

    # Evaluate calibrated out-of-sample probabilities & Brier score
    p_bull = [0.0] * n
    p_bear = [0.0] * n
    brier_sum = 0.0
    brier_cnt = 0
    cal_bins = [[0, 0.0, 0] for _ in range(5)]  # [count, sum_pred, sum_actual]
    for i in range(test_start, usable_end):
        pb = _predict_logreg(w_bull, features_bull[i])
        ps = _predict_logreg(w_bear, features_bear[i])
        p_bull[i] = pb
        p_bear[i] = ps
        brier_sum += (pb - bull_y[i]) ** 2 + (ps - bear_y[i]) ** 2
        brier_cnt += 2
        for pred, act in ((pb, bull_y[i]), (ps, bear_y[i])):
            bi = min(4, int(pred * 5))
            cal_bins[bi][0] += 1
            cal_bins[bi][1] += pred
            cal_bins[bi][2] += act

    brier_score = round(brier_sum / brier_cnt, 4) if brier_cnt else None
    calibration = []
    labels = ["0-20%", "20-40%", "40-60%", "60-80%", "80-100%"]
    for label, (cnt, sp, sa) in zip(labels, cal_bins):
        calibration.append({
            "bin": label,
            "count": cnt,
            "avg_predicted_pct": round((sp / cnt) * 100, 1) if cnt else 0.0,
            "actual_reversal_pct": round((sa / cnt) * 100, 1) if cnt else 0.0,
        })

    # Historical conditional probability table on full usable history
    cond_defs = [
        ("RSI Divergence", lambda f: f["rsi_divergence"]),
        ("VWAP Deviation", lambda f: f["vwap_deviation"]),
        ("Liquidity Sweep", lambda f: f["liquidity_sweep"]),
        ("Volume Exhaustion", lambda f: f["volume_exhaustion"]),
        ("Candle Rejection", lambda f: f["candle_rejection"]),
        ("VWAP + Liquidity Sweep", lambda f: f["vwap_deviation"] and f["liquidity_sweep"]),
        ("Sweep + Volume Exhaustion", lambda f: f["liquidity_sweep"] and f["volume_exhaustion"]),
        ("Strong Setup (Score ≥ 55)", None),
    ]
    cond_table = []
    for name, fn in cond_defs:
        tot = 0
        wins = 0
        for i in range(test_start, usable_end):
            hit_b = (scores_bull[i] >= req.score_threshold) if fn is None else fn(flags_bull[i])
            hit_s = (scores_bear[i] >= req.score_threshold) if fn is None else fn(flags_bear[i])
            if hit_b:
                tot += 1
                wins += bull_y[i]
            if hit_s:
                tot += 1
                wins += bear_y[i]
        cond_table.append({
            "setup": name,
            "setups": tot,
            "wins": wins,
            "probability_pct": round((wins / tot) * 100, 1) if tot else 0.0,
        })

    # Trade simulation strictly on out-of-sample walk-forward window [test_start, n)
    cash = req.capital_usd
    peak = cash
    max_dd_usd = 0.0
    max_dd_pct = 0.0
    trades = []
    regime_stats: dict[str, list[float]] = {}
    i = test_start
    while i < n - 1:
        a = atr[i]
        if a <= 0:
            i += 1
            continue
        side: str | None = None
        prob = 0.0
        score = 0.0
        if req.entry_model == "probability_engine":
            if p_bull[i] >= req.prob_threshold and p_bull[i] >= p_bear[i]:
                side, prob, score = "long", p_bull[i], scores_bull[i]
            elif p_bear[i] >= req.prob_threshold and p_bear[i] > p_bull[i]:
                side, prob, score = "short", p_bear[i], scores_bear[i]
        elif req.entry_model == "weighted_score":
            if scores_bull[i] >= req.score_threshold and scores_bull[i] >= scores_bear[i]:
                side, prob, score = "long", p_bull[i], scores_bull[i]
            elif scores_bear[i] >= req.score_threshold and scores_bear[i] > scores_bull[i]:
                side, prob, score = "short", p_bear[i], scores_bear[i]
        else:  # retracement_zones (50% / 61.8% causal swing pullback)
            s_hi = max(bars[j].h for j in range(i - look, i))
            s_lo = min(bars[j].l for j in range(i - look, i))
            span = s_hi - s_lo
            if span >= a * 1.5:
                z50 = s_hi - 0.50 * span
                z618 = s_hi - 0.618 * span
                if z618 <= bars[i].c <= z50 and scores_bull[i] >= 25:
                    side, prob, score = "long", p_bull[i], scores_bull[i]
                elif (s_lo + 0.50 * span) <= bars[i].c <= (s_lo + 0.618 * span) and scores_bear[i] >= 25:
                    side, prob, score = "short", p_bear[i], scores_bear[i]

        if side is None:
            i += 1
            continue

        entry_px = bars[i].c
        sl_dist = req.invalidation_atr_mult * a
        tp_dist = req.reversal_atr_mult * a
        sl_px = entry_px - sl_dist if side == "long" else entry_px + sl_dist
        tp_px = entry_px + tp_dist if side == "long" else entry_px - tp_dist
        end_j = min(n - 1, i + req.horizon_bars)
        exit_j = end_j
        exit_px = bars[end_j].c
        reason = "time_exit"
        for j in range(i + 1, end_j + 1):
            if side == "long":
                if bars[j].l <= sl_px:
                    exit_j, exit_px, reason = j, sl_px, "stop_loss"
                    break
                if bars[j].h >= tp_px:
                    exit_j, exit_px, reason = j, tp_px, "take_profit"
                    break
            else:
                if bars[j].h >= sl_px:
                    exit_j, exit_px, reason = j, sl_px, "stop_loss"
                    break
                if bars[j].l <= tp_px:
                    exit_j, exit_px, reason = j, tp_px, "take_profit"
                    break

        move = (exit_px - entry_px) if side == "long" else (entry_px - exit_px)
        qty_units = req.lots * contract_value
        gross = move * qty_units
        fees = (entry_px + exit_px) * qty_units * fee_rate
        net = gross - fees
        risk_usd = sl_dist * qty_units
        r_mult = net / risk_usd if risk_usd > 0 else 0.0

        cash += net
        if cash > peak:
            peak = cash
        dd = peak - cash
        dd_pct = (dd / peak) * 100 if peak > 0 else 0.0
        if dd > max_dd_usd:
            max_dd_usd = dd
        if dd_pct > max_dd_pct:
            max_dd_pct = dd_pct

        reg = regimes[i]
        rs = regime_stats.setdefault(reg, [0.0, 0.0, 0.0])  # [count, wins, net]
        rs[0] += 1
        if net > 0:
            rs[1] += 1
        rs[2] += net

        trades.append({
            "side": side,
            "opened_at": datetime.fromtimestamp(bars[i].ts, UTC).isoformat(),
            "closed_at": datetime.fromtimestamp(bars[exit_j].ts, UTC).isoformat(),
            "entry": round(entry_px, 2),
            "exit": round(exit_px, 2),
            "lots": req.lots,
            "regime": reg,
            "score": round(score, 1),
            "prob_pct": round(prob * 100, 1),
            "gross": round(gross, 4),
            "fees": round(fees, 4),
            "net": round(net, 4),
            "r_multiple": round(r_mult, 2),
            "reason": reason,
        })
        i = exit_j + 1

    t_count = len(trades)
    wins = [t for t in trades if t["net"] > 0]
    losses = [t for t in trades if t["net"] <= 0]
    gross_win = sum(t["net"] for t in wins)
    gross_loss = abs(sum(t["net"] for t in losses))
    net_pnl = cash - req.capital_usd
    win_rate = (len(wins) / t_count) * 100 if t_count else 0.0
    pf = (gross_win / gross_loss) if gross_loss > 0 else (99.0 if gross_win > 0 else 0.0)
    expectancy_r = sum(t["r_multiple"] for t in trades) / t_count if t_count else 0.0
    rr = req.reversal_atr_mult / req.invalidation_atr_mult if req.invalidation_atr_mult > 0 else 1.0
    breakeven_wr = (1.0 / (1.0 + rr)) * 100

    regime_breakdown = [
        {
            "regime": reg,
            "trades": int(vals[0]),
            "win_rate_pct": round((vals[1] / vals[0]) * 100, 1) if vals[0] else 0.0,
            "net_pnl_usd": round(vals[2], 2),
        }
        for reg, vals in sorted(regime_stats.items(), key=lambda kv: -kv[1][0])
    ]

    return {
        "bars": n,
        "test_bars": max(0, usable_end - test_start),
        "capital_usd": round(req.capital_usd, 2),
        "ending_equity_usd": round(cash, 2),
        "net_pnl_usd": round(net_pnl, 2),
        "return_pct": round((net_pnl / req.capital_usd) * 100, 2) if req.capital_usd else 0.0,
        "max_drawdown_usd": round(max_dd_usd, 2),
        "max_drawdown_pct": round(max_dd_pct, 2),
        "trades_count": t_count,
        "win_rate_pct": round(win_rate, 2),
        "profit_factor": round(pf, 2),
        "expectancy_r": round(expectancy_r, 3),
        "breakeven_win_rate_pct": round(breakeven_wr, 1),
        "brier_score": brier_score,
        "fees_usd": round(sum(t["fees"] for t in trades), 4),
        "conditional_probs": cond_table,
        "calibration": calibration,
        "regimes": regime_breakdown,
        "trades": trades[-150:],
    }


def run_swing_reversal(req: SwingReversalRequest) -> dict:
    symbol = req.symbol.upper()
    is_mt5_gold = symbol == "XAUUSD"
    if is_mt5_gold:
        inst = _xauusd_spec()
        fee_rate = 0.0 if req.zero_fee_mt5 else float(inst.fee_rate(taker=True)) * req.fee_multiplier
        contract_value = 1.0  # 1 unit = 1 oz gold per lot in XAUUSD CFD simulation
    else:
        inst = load_spec(symbol)
        if inst is None:
            return {"symbol": symbol, "error": f"{symbol} contract specification not synced yet.", "results": []}
        fee_rate = float(inst.fee_rate(taker=True)) * req.fee_multiplier
        contract_value = float(inst.contract_value)

    snap_meta = gold_data.latest_snapshot(symbol)
    if snap_meta is None:
        return {"symbol": symbol, "error": f"No historical snapshot stored for {symbol} yet.", "results": []}
    snap = gold_data.load_snapshot(snap_meta["id"])

    start_s = int(datetime.combine(req.start_date, time.min, UTC).timestamp())
    end_s = int(datetime.combine(req.end_date + timedelta(days=1), time.min, UTC).timestamp())
    rows = list(gold_data.ReplaySeries(snap, "trade", start_s, end_s))
    if not rows:
        return {
            "symbol": symbol,
            "error": f"No historical candles found for {symbol} in {req.start_date} → {req.end_date}.",
            "results": [],
        }

    base_bars = [
        Bar(ts=int(r[0]), o=float(r[1]), h=float(r[2]), l=float(r[3]), c=float(r[4]), v=float(r[5] or 0.0))
        for r in rows
    ]
    duration_days = (req.end_date - req.start_date).days + 1
    results = []
    for tf in sorted(set(req.timeframes)):
        if tf not in (1, 5, 15, 30, 60):
            continue
        if tf == 1:
            tf_bars = base_bars
        else:
            agg = aggregate(rows, tf)
            tf_bars = [Bar(ts=int(b.start), o=float(b.open), h=float(b.high), l=float(b.low), c=float(b.close), v=float(b.volume or 0.0)) for b in agg]
        metrics = _analyze_timeframe(tf_bars, req, fee_rate, contract_value)
        results.append({"timeframe_min": tf, **metrics})

    return {
        "symbol": symbol,
        "start_date": req.start_date.isoformat(),
        "end_date": req.end_date.isoformat(),
        "duration_days": duration_days,
        "entry_model": req.entry_model,
        "capital_usd": req.capital_usd,
        "lots": req.lots,
        "fee_model": "Zero fee (MT5 XAUUSD)" if (is_mt5_gold and req.zero_fee_mt5) else f"Exchange taker fee + 18% GST ({fee_rate * 100:.4f}%)",
        "source": f"Local archive ({symbol}) · {len(base_bars):,} 1m candles · Chronological walk-forward with {req.horizon_bars}-bar purge gap",
        "results": results,
    }
