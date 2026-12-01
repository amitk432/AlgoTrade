"""Quantitative research helpers: Monte Carlo resampling, Walk-Forward, and Parameter Heatmaps."""

from __future__ import annotations

import gzip
from json import loads
from math import sqrt
from pathlib import Path
from random import Random


def _percentile(sorted_vals: list[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = (len(sorted_vals) - 1) * (pct / 100.0)
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = idx - lo
    return round(sorted_vals[lo] * (1 - frac) + sorted_vals[hi] * frac, 2)


def extract_trade_pnls(result_payload: dict) -> tuple[float, list[float]]:
    """Extract initial capital and chronological per-session net P&L list from a saved backtest."""
    capital = float(result_payload.get("initial_capital_usd") or 100.0)
    if capital <= 0:
        capital = 100.0
    trades = result_payload.get("trades") or result_payload.get("sessions") or []
    pnls: list[float] = []
    for t in trades:
        if not isinstance(t, dict):
            continue
        val = t.get("net_pnl_usd")
        if val is None:
            val = t.get("pnl_usd")
        if val is not None:
            pnls.append(float(val))
    return capital, pnls


def run_monte_carlo(
    pnls: list[float],
    initial_capital: float = 100.0,
    simulations: int = 1000,
    seed: int = 42,
) -> dict:
    """Bootstrap resample trade P&Ls with replacement to estimate return & drawdown distributions."""
    if not pnls:
        raise ValueError("Saved backtest has no trade P&Ls for Monte Carlo resampling.")

    rng = Random(seed)
    n_trades = len(pnls)
    final_equities: list[float] = []
    return_pcts: list[float] = []
    max_dds: list[float] = []
    depleted_count = 0
    sample_paths: list[list[float]] = []

    for sim_idx in range(simulations):
        eq = initial_capital
        peak = initial_capital
        max_dd = 0.0
        depleted = False
        path = [round(eq, 2)] if sim_idx < 12 else []
        step = max(1, n_trades // 40)

        for i in range(n_trades):
            eq += rng.choice(pnls)
            if eq <= 0:
                depleted = True
            peak = max(peak, eq)
            if peak > 0:
                dd = ((peak - eq) / peak) * 100.0
                max_dd = max(max_dd, dd)
            if sim_idx < 12 and (i % step == 0 or i == n_trades - 1):
                path.append(round(eq, 2))

        if depleted:
            depleted_count += 1
        final_equities.append(eq)
        return_pcts.append(((eq - initial_capital) / initial_capital) * 100.0)
        max_dds.append(max_dd)
        if sim_idx < 12:
            sample_paths.append(path)

    final_equities.sort()
    return_pcts.sort()
    max_dds.sort()

    # Build 10-bin return histogram
    lo_r, hi_r = return_pcts[0], return_pcts[-1]
    bins = []
    if hi_r > lo_r:
        width = (hi_r - lo_r) / 10.0
        counts = [0] * 10
        for r in return_pcts:
            b = min(9, int((r - lo_r) / width))
            counts[b] += 1
        for b in range(10):
            bins.append({
                "range_label": f"{round(lo_r + b * width, 1)}%..{round(lo_r + (b + 1) * width, 1)}%",
                "count": counts[b],
            })
    else:
        bins.append({"range_label": f"{round(lo_r, 1)}%", "count": len(return_pcts)})

    return {
        "simulations": simulations,
        "seed": seed,
        "trades_per_path": n_trades,
        "initial_capital_usd": round(initial_capital, 2),
        "depletion_probability_pct": round((depleted_count / simulations) * 100.0, 2),
        "equity_percentiles": {
            "p5": _percentile(final_equities, 5),
            "p25": _percentile(final_equities, 25),
            "p50": _percentile(final_equities, 50),
            "p75": _percentile(final_equities, 75),
            "p95": _percentile(final_equities, 95),
        },
        "return_pct_percentiles": {
            "p5": _percentile(return_pcts, 5),
            "p25": _percentile(return_pcts, 25),
            "p50": _percentile(return_pcts, 50),
            "p75": _percentile(return_pcts, 75),
            "p95": _percentile(return_pcts, 95),
        },
        "max_drawdown_pct_percentiles": {
            "p5": _percentile(max_dds, 5),
            "p50": _percentile(max_dds, 50),
            "p95": _percentile(max_dds, 95),
        },
        "histogram": bins,
        "sample_paths": sample_paths,
        "assumptions": "IID bootstrap resampling with replacement; ignores serial autocorrelation and regime clustering.",
    }


def _window_stats(slice_pnls: list[float], initial_capital: float) -> dict:
    if not slice_pnls:
        return {"trades": 0, "net_pnl_usd": 0.0, "return_pct": 0.0, "win_rate_pct": 0.0, "sharpe": 0.0}
    net = sum(slice_pnls)
    wins = sum(1 for p in slice_pnls if p > 0)
    mean = net / len(slice_pnls)
    var = sum((p - mean) ** 2 for p in slice_pnls) / max(1, len(slice_pnls) - 1)
    std = sqrt(var) if var > 0 else 0.0
    sharpe = (mean / std) * sqrt(252) if std > 0 else 0.0
    return {
        "trades": len(slice_pnls),
        "net_pnl_usd": round(net, 2),
        "return_pct": round((net / initial_capital) * 100.0, 2),
        "win_rate_pct": round((wins / len(slice_pnls)) * 100.0, 2),
        "sharpe": round(sharpe, 2),
    }


def run_walk_forward(
    pnls: list[float],
    initial_capital: float = 100.0,
    folds: int = 4,
    in_sample_ratio: float = 0.7,
) -> dict:
    """Evaluate rolling in-sample vs out-of-sample stability across `folds` chronological windows."""
    if len(pnls) < max(8, folds * 2):
        raise ValueError("Not enough trades in saved backtest for walk-forward splitting.")

    fold_size = len(pnls) // folds
    results = []
    for f in range(folds):
        start = f * fold_size
        end = len(pnls) if f == folds - 1 else (f + 1) * fold_size
        chunk = pnls[start:end]
        split = max(1, min(len(chunk) - 1, int(len(chunk) * in_sample_ratio)))
        is_stats = _window_stats(chunk[:split], initial_capital)
        oos_stats = _window_stats(chunk[split:], initial_capital)
        results.append({
            "fold": f + 1,
            "is_trades": is_stats["trades"],
            "oos_trades": oos_stats["trades"],
            "is_return_pct": is_stats["return_pct"],
            "oos_return_pct": oos_stats["return_pct"],
            "is_win_rate_pct": is_stats["win_rate_pct"],
            "oos_win_rate_pct": oos_stats["win_rate_pct"],
            "is_sharpe": is_stats["sharpe"],
            "oos_sharpe": oos_stats["sharpe"],
        })

    avg_is = sum(r["is_return_pct"] for r in results) / len(results)
    avg_oos = sum(r["oos_return_pct"] for r in results) / len(results)
    efficiency = round(avg_oos / avg_is, 2) if avg_is != 0 else 0.0

    return {
        "folds": results,
        "avg_is_return_pct": round(avg_is, 2),
        "avg_oos_return_pct": round(avg_oos, 2),
        "oos_efficiency_ratio": efficiency,
        "positive_oos_folds": sum(1 for r in results if r["oos_return_pct"] > 0),
    }


def build_parameter_heatmap(
    runs_gz_path: Path,
    x_axis: str = "entry_time",
    y_axis: str = "exit_time",
    metric: str = "return_pct",
) -> dict:
    """Aggregate an automation `runs.jsonl.gz` artifact into a 2D sensitivity matrix."""
    if not runs_gz_path.is_file():
        raise FileNotFoundError("Automation runs artifact not found.")

    grid: dict[tuple[str, str], list[float]] = {}
    x_seen: set[str] = set()
    y_seen: set[str] = set()

    with gzip.open(runs_gz_path, "rt", encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            row = loads(line)
            xv = str(row.get(x_axis, "—"))
            yv = str(row.get(y_axis, "—"))
            val = row.get(metric)
            if val is None:
                continue
            x_seen.add(xv)
            y_seen.add(yv)
            grid.setdefault((xv, yv), []).append(float(val))

    x_values = sorted(x_seen)
    y_values = sorted(y_seen)
    cells = []
    for yv in y_values:
        for xv in x_values:
            vals = grid.get((xv, yv), [])
            cells.append({
                "x": xv,
                "y": yv,
                "value": round(sum(vals) / len(vals), 2) if vals else None,
                "count": len(vals),
            })

    return {
        "x_axis": x_axis,
        "y_axis": y_axis,
        "metric": metric,
        "x_values": x_values,
        "y_values": y_values,
        "cells": cells,
    }
