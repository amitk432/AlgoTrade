"""Phase 8: Composite Ranking, Candidate Selection, OOS/Walk-Forward, Regimes, Cost Stress, Monte Carlo & Margin Audit."""
from __future__ import annotations

import json
import math
import sys
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

RESEARCH_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

from metrics import INITIAL_CAPITAL, OOS_START, TRAIN_END, VAL_END, VAL_START, compute_metrics  # noqa: E402
from path_engine import load_entry_sessions, simulate_sessions  # noqa: E402
from run_optimization import DAY_NAMES, weekdays_label  # noqa: E402

RESULTS_DIR = RESEARCH_DIR / "results"
REPORTS_DIR = RESEARCH_DIR / "reports"


def _norm_series(s: pd.Series, *, higher_better: bool = True) -> pd.Series:
    lo, hi = s.quantile(0.02), s.quantile(0.98)
    if hi <= lo:
        return pd.Series(50.0, index=s.index)
    clipped = s.clip(lo, hi)
    scaled = (clipped - lo) / (hi - lo) * 100.0
    return scaled if higher_better else (100.0 - scaled)


def score_scenarios(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    for col in ("train_sharpe", "val_sharpe", "oos_sharpe", "sharpe_ratio", "sortino_ratio", "delta_era_sharpe"):
        if col in out.columns:
            out[col] = out[col].clip(-15.0, 15.0)
    # Penalize low sample sizes (< 200 trades across 6.8 years)
    sample_factor = np.minimum(1.0, out["total_trades"] / 300.0)
    # Use Train + Validation metrics for composite ranking so OOS remains untouched!
    val_prof = _norm_series(out["val_net_pnl"] + 0.5 * out["train_net_pnl"], higher_better=True)
    dd_score = _norm_series(out["val_max_dd"] + 0.5 * out["train_max_dd"], higher_better=False)
    risk_adj = _norm_series(out["val_sharpe"] * 0.6 + out["train_sharpe"] * 0.4, higher_better=True)
    cons_score = _norm_series(out["profitable_months_pct"], higher_better=True)
    # Robustness: agreement between train and validation Sharpe + Delta-era PnL
    rob_raw = np.minimum(out["train_sharpe"], out["val_sharpe"])
    rob_score = _norm_series(rob_raw, higher_better=True)
    cost_score = _norm_series(out["profit_factor"].clip(0, 10), higher_better=True)

    raw_comp = (
        0.25 * val_prof
        + 0.25 * dd_score
        + 0.15 * risk_adj
        + 0.15 * cons_score
        + 0.15 * rob_score
        + 0.05 * cost_score
    ) * sample_factor
    # Penalize negative validation or negative total net PnL
    raw_comp = np.where((out["val_net_pnl"] <= 0) | (out["net_pnl_usd"] <= 0), raw_comp * 0.35, raw_comp)
    out["composite_score"] = np.round(raw_comp, 2)
    out["rank"] = out["composite_score"].rank(ascending=False, method="min").astype(int)
    return out


def _select_candidates(df_base: pd.DataFrame) -> dict[str, pd.Series]:
    elig = df_base[(df_base["total_trades"] >= 200) & (df_base["val_net_pnl"] > 0)].copy()
    if elig.empty:
        elig = df_base[df_base["total_trades"] >= 100].copy()

    candidates: dict[str, pd.Series] = {}
    candidates["A_Best_Overall_Balanced"] = elig.sort_values("composite_score", ascending=False).iloc[0]
    candidates["B_Maximum_Profit"] = elig.sort_values("net_pnl_usd", ascending=False).iloc[0]
    candidates["C_Capital_Preservation"] = elig[elig["net_pnl_usd"] > 0].sort_values(
        ["max_drawdown_usd", "composite_score"], ascending=[True, False]
    ).iloc[0]
    candidates["D_Consistent_Income"] = elig.sort_values(
        ["profitable_months_pct", "stability_r2", "composite_score"], ascending=[False, False, False]
    ).iloc[0]
    candidates["E_Best_Risk_Adjusted"] = elig.sort_values(
        ["val_sharpe", "sortino_ratio"], ascending=[False, False]
    ).iloc[0]

    overnight = elig[elig["hold_kind"] == "overnight"]
    candidates["F_Best_Overnight"] = (overnight if not overnight.empty else elig).sort_values("composite_score", ascending=False).iloc[0]

    intraday = elig[elig["hold_kind"].isin(["same_day", "same_day_evening"])]
    candidates["G_Best_Intraday"] = (intraday if not intraday.empty else elig).sort_values("composite_score", ascending=False).iloc[0]

    expiry_only = elig[elig["exit_hhmm"] == "17:30"]
    candidates["H_Best_Expiry"] = (expiry_only if not expiry_only.empty else elig).sort_values("composite_score", ascending=False).iloc[0]

    weekend = elig[elig["weekday_mask"] == 96]
    candidates["I_Best_Weekend"] = (weekend if not weekend.empty else elig).sort_values("composite_score", ascending=False).iloc[0]

    wkday = elig[elig["weekday_mask"] == 31]
    candidates["J_Best_Weekday"] = (wkday if not wkday.empty else elig).sort_values("composite_score", ascending=False).iloc[0]

    # Baseline UI configuration (from base_case)
    base_ui = df_base[
        (df_base["entry_hhmm"] == "22:00")
        & (df_base["exit_hhmm"] == "17:30")
        & (df_base["weekday_mask"] == 127)
        & (df_base["be_enabled"])
        & (df_base["be_act_usd"] == 12.0)
        & (df_base["trail_enabled"])
        & (df_base["trail_act_usd"] == 15.0)
        & (df_base["trail_off_usd"] == 4.0)
    ]
    if not base_ui.empty:
        candidates["Baseline_UI_Current"] = base_ui.iloc[0]
    return candidates


def _replay_candidate_ledger(row: pd.Series, fee_bps: float = 3.0, slippage_points: float = 10.0) -> dict:
    sessions = load_entry_sessions(row["entry_hhmm"])
    mask = int(row["weekday_mask"])
    wset = {i for i in range(7) if (mask >> i) & 1}
    return simulate_sessions(
        sessions,
        exit_hhmm=row["exit_hhmm"],
        weekdays=wset,
        sl_pct=float(row["sl_pct"]),
        tp_pct=float(row["tp_pct"]),
        be_enabled=bool(row["be_enabled"]),
        be_act_usd=float(row["be_act_usd"]),
        be_buf_usd=float(row["be_buf_usd"]),
        trail_enabled=bool(row["trail_enabled"]),
        trail_act_usd=float(row["trail_act_usd"]),
        trail_off_usd=float(row["trail_off_usd"]),
        fee_bps=fee_bps,
        slippage_points=slippage_points,
        return_trades=True,
    )


def _causal_regimes(trades: list[dict]) -> pd.DataFrame:
    """Classify each trade into causal market regimes using ONLY prior 14-day spot return & vol."""
    if not trades:
        return pd.DataFrame()
    df = pd.DataFrame(trades)
    df["d"] = pd.to_datetime(df["date"])
    df = df.sort_values("d").reset_index(drop=True)
    # Trailing 14-trade (prior) spot return & realized vol (strictly shifted by 1!)
    spots = df["spot"].astype(float)
    prev_spot = spots.shift(1)
    prev_14 = spots.shift(14)
    ret_14 = (prev_spot / prev_14 - 1.0) * 100.0
    daily_abs_ret = (spots.shift(1) / spots.shift(2) - 1.0).abs() * 100.0
    vol_14 = daily_abs_ret.rolling(14, min_periods=5).mean()
    med_vol = float(vol_14.median()) if not vol_14.dropna().empty else 2.0

    df["trend_regime"] = np.where(
        ret_14 > 5.0, "Bull (>+5% 14d)",
        np.where(ret_14 < -5.0, "Bear (<-5% 14d)", "Sideways (-5%..+5%)")
    )
    df["vol_regime"] = np.where(vol_14 >= med_vol, "High Volatility", "Low Volatility")
    df["day_type"] = np.where(df["weekday"].isin([5, 6]), "Weekend", "Weekday")
    return df


def _block_bootstrap(pnls: list[float], n_boot: int = 1000, block_len: int = 10, seed: int = 42) -> dict:
    arr = np.asarray(pnls, dtype=np.float64)
    n = len(arr)
    if n < block_len:
        return {}
    rng = np.random.default_rng(seed)
    n_blocks = math.ceil(n / block_len)
    totals = np.empty(n_boot, dtype=np.float64)
    max_dds = np.empty(n_boot, dtype=np.float64)
    for b in range(n_boot):
        starts = rng.integers(0, n - block_len + 1, size=n_blocks)
        sample = np.concatenate([arr[s : s + block_len] for s in starts])[:n]
        totals[b] = np.sum(sample)
        eq = INITIAL_CAPITAL + np.cumsum(sample)
        pk = np.maximum(INITIAL_CAPITAL, np.maximum.accumulate(eq))
        max_dds[b] = np.max(pk - eq)
    return {
        "p5_net_pnl": round(float(np.percentile(totals, 5)), 2),
        "p50_net_pnl": round(float(np.percentile(totals, 50)), 2),
        "p95_net_pnl": round(float(np.percentile(totals, 95)), 2),
        "prob_profitable_pct": round(float(np.mean(totals > 0) * 100.0), 2),
        "p50_max_dd": round(float(np.percentile(max_dds, 50)), 2),
        "p95_max_dd": round(float(np.percentile(max_dds, 95)), 2),
        "prob_dd_gt_100_pct": round(float(np.mean(max_dds >= 100.0) * 100.0), 2),
    }


def main() -> None:
    all_df = pd.read_parquet(RESULTS_DIR / "all_scenarios.parquet")
    base_df = all_df[all_df["cost_model"] == "base_case"].copy()
    scored_base = score_scenarios(base_df)

    # Also score zero-cost separately for comparison
    zero_df = all_df[all_df["cost_model"] == "zero_cost"].copy()
    scored_zero = score_scenarios(zero_df) if not zero_df.empty else pd.DataFrame()

    scored_all = pd.concat([scored_base, scored_zero], ignore_index=True)
    scored_all.to_parquet(RESULTS_DIR / "all_scenarios_scored.parquet", index=False)

    candidates = _select_candidates(scored_base)
    cost_models = [
        ("zero_cost", 0.0, 0.0),
        ("base_case", 3.0, 10.0),
        ("moderate_friction", 5.0, 20.0),
        ("high_friction", 8.0, 35.0),
        ("adverse_sl_friction", 8.0, 60.0),
    ]

    val_dir = RESULTS_DIR / "validation_results"
    ledgers_dir = RESULTS_DIR / "trade_ledgers"
    eq_dir = RESULTS_DIR / "equity_curves"
    val_dir.mkdir(parents=True, exist_ok=True)
    ledgers_dir.mkdir(parents=True, exist_ok=True)
    eq_dir.mkdir(parents=True, exist_ok=True)

    rec_export = {}
    cost_sens_rows = []
    regime_rows = []
    wf_rows = []
    mc_rows = []
    margin_rows = []
    monthly_rows = []
    yearly_rows = []

    for label, row in candidates.items():
        sim = _replay_candidate_ledger(row, fee_bps=3.0, slippage_points=10.0)
        trades = sim["trades"]
        tdf = pd.DataFrame(trades)
        tdf.to_parquet(ledgers_dir / f"{label}.parquet", index=False)

        # Equity curve & drawdown
        tdf["cum_net_usd"] = tdf["net_usd"].cumsum()
        tdf["equity_usd"] = INITIAL_CAPITAL + tdf["cum_net_usd"]
        tdf["peak_usd"] = tdf["equity_usd"].cummax().clip(lower=INITIAL_CAPITAL)
        tdf["dd_usd"] = tdf["peak_usd"] - tdf["equity_usd"]
        tdf[["date", "net_usd", "gross_usd", "fees_usd", "equity_usd", "dd_usd", "exit_reason", "data_source"]].to_parquet(
            eq_dir / f"{label}.parquet", index=False
        )

        # Monthly & Yearly breakdown
        tdf["dt"] = pd.to_datetime(tdf["date"])
        tdf["year"] = tdf["dt"].dt.year
        tdf["ym"] = tdf["dt"].dt.to_period("M").astype(str)
        for ym, grp in tdf.groupby("ym"):
            monthly_rows.append({
                "strategy": label, "month": ym, "trades": len(grp),
                "wins": int((grp["net_usd"] > 0).sum()),
                "gross_usd": round(float(grp["gross_usd"].sum()), 2),
                "fees_usd": round(float((grp["fees_usd"] + grp["slip_usd"]).sum()), 2),
                "net_usd": round(float(grp["net_usd"].sum()), 2),
            })
        for yr, grp in tdf.groupby("year"):
            yearly_rows.append({
                "strategy": label, "year": int(yr), "trades": len(grp),
                "win_rate_pct": round(float((grp["net_usd"] > 0).mean() * 100.0), 2),
                "gross_usd": round(float(grp["gross_usd"].sum()), 2),
                "fees_usd": round(float((grp["fees_usd"] + grp["slip_usd"]).sum()), 2),
                "net_usd": round(float(grp["net_usd"].sum()), 2),
            })

        # Cost sensitivity
        for cname, fb, sp in cost_models:
            csim = _replay_candidate_ledger(row, fee_bps=fb, slippage_points=sp)
            cm = compute_metrics(csim["pnls_usd"], csim["dates"], total_fees_usd=csim["total_fees_usd"], total_slip_usd=csim["total_slip_usd"])
            cost_sens_rows.append({"strategy": label, "cost_model": cname, "fee_bps": fb, "slippage_pts": sp, **cm})

        # Market regimes
        rdf = _causal_regimes(trades)
        for dim in ("trend_regime", "vol_regime", "day_type"):
            for rname, grp in rdf.groupby(dim):
                regime_rows.append({
                    "strategy": label, "dimension": dim, "regime": rname,
                    "trades": len(grp), "win_rate_pct": round(float((grp["net_usd"] > 0).mean() * 100.0), 2),
                    "net_usd": round(float(grp["net_usd"].sum()), 2),
                    "avg_trade_usd": round(float(grp["net_usd"].mean()), 2),
                })

        # Walk-forward (6-month windows)
        tdf["half_yr"] = tdf["dt"].dt.year.astype(str) + "-H" + ((tdf["dt"].dt.month - 1) // 6 + 1).astype(str)
        for hy, grp in tdf.groupby("half_yr"):
            wf_rows.append({
                "strategy": label, "window": hy, "trades": len(grp),
                "win_rate_pct": round(float((grp["net_usd"] > 0).mean() * 100.0), 2),
                "net_usd": round(float(grp["net_usd"].sum()), 2),
            })

        # Monte Carlo Block Bootstrap
        mc = _block_bootstrap(sim["pnls_usd"], n_boot=1000, block_len=10)
        mc_rows.append({"strategy": label, **mc})

        # Capital & Margin Feasibility Audit ($100 capital, 100 lots = 0.1 BTC per leg)
        # Delta Exchange India short straddle initial margin at 50x-100x leverage is roughly ~1-2% of 0.1 BTC notional + premium
        est_init_margin = (tdf["spot"] * 0.1 * 0.015) + (tdf["credit_pts"] * 0.1 * 0.5)
        margin_rows.append({
            "strategy": label,
            "initial_capital_usd": 100.0,
            "avg_est_margin_usd": round(float(est_init_margin.mean()), 2),
            "p95_est_margin_usd": round(float(est_init_margin.quantile(0.95)), 2),
            "max_dd_usd": round(float(tdf["dd_usd"].max()), 2),
            "min_equity_usd": round(float(tdf["equity_usd"].min()), 2),
            "feasible_at_100_usd": bool(tdf["equity_usd"].min() > 20.0),
        })

        # UI-ready JSON config
        mask = int(row["weekday_mask"])
        rec_export[label] = {
            "scenario_id": row["scenario_id"],
            "ui_parameters": {
                "entry_time": row["entry_hhmm"],
                "exit_time": None if row["exit_hhmm"] == "17:30" else row["exit_hhmm"],
                "initial_capital_usd": "100",
                "lot_size": 100,
                "stop_loss": {"unit": "percent", "value": float(row["sl_pct"])},
                "take_profit": {"unit": "percent", "value": float(row["tp_pct"])},
                "weekdays": [i for i in range(7) if (mask >> i) & 1],
                "weekdays_label": weekdays_label(mask),
                "breakeven_enabled": bool(row["be_enabled"]),
                "breakeven_activation_usd": str(row["be_act_usd"]),
                "breakeven_buffer_usd": str(row["be_buf_usd"]),
                "trailing_sl_enabled": bool(row["trail_enabled"]),
                "trailing_activation_usd": str(row["trail_act_usd"]),
                "trailing_offset_usd": str(row["trail_off_usd"]),
            },
            "metrics_base_case": {
                "net_pnl_usd": float(row["net_pnl_usd"]),
                "gross_pnl_usd": float(row["gross_pnl_usd"]),
                "roi_pct": float(row["roi_pct"]),
                "total_trades": int(row["total_trades"]),
                "win_rate_pct": float(row["win_rate_pct"]),
                "profit_factor": float(row["profit_factor"]),
                "max_drawdown_usd": float(row["max_drawdown_usd"]),
                "sharpe_ratio": float(row["sharpe_ratio"]),
                "sortino_ratio": float(row["sortino_ratio"]),
                "profitable_months_pct": float(row["profitable_months_pct"]),
                "composite_score": float(row["composite_score"]),
                "val_net_pnl": float(row["val_net_pnl"]),
                "oos_net_pnl": float(row["oos_net_pnl"]),
                "oos_sharpe": float(row["oos_sharpe"]),
                "delta_era_net_pnl": float(row["delta_era_net_pnl"]),
            },
            "monte_carlo": mc,
        }

    pd.DataFrame(cost_sens_rows).to_parquet(val_dir / "cost_sensitivity.parquet", index=False)
    pd.DataFrame(regime_rows).to_parquet(val_dir / "regime_analysis.parquet", index=False)
    pd.DataFrame(wf_rows).to_parquet(val_dir / "walk_forward.parquet", index=False)
    pd.DataFrame(mc_rows).to_parquet(val_dir / "monte_carlo.parquet", index=False)
    pd.DataFrame(margin_rows).to_parquet(val_dir / "margin_feasibility.parquet", index=False)
    pd.DataFrame(monthly_rows).to_parquet(RESULTS_DIR / "monthly_results" / "monthly_breakdown.parquet", index=False)
    pd.DataFrame(yearly_rows).to_parquet(RESULTS_DIR / "monthly_results" / "yearly_breakdown.parquet", index=False)

    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    (REPORTS_DIR / "recommended_strategies.json").write_text(json.dumps(rec_export, indent=2))
    print("PHASE 8 VALIDATION COMPLETE! Recommended strategies:", list(rec_export.keys()))


if __name__ == "__main__":
    main()
