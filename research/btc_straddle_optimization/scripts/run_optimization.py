"""Multi-stage BTC ATM Short Straddle Optimization Engine (Phases 1-7).

Resumable, checkpointed, resource-aware, and parity-verified against btc_straddle.py.
"""
from __future__ import annotations

import hashlib
import json
import os
import random
import sys
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import date, datetime, time, timedelta
from pathlib import Path
from time import perf_counter

import pandas as pd
import psutil

RESEARCH_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

from metrics import compute_metrics, split_metrics  # noqa: E402
from path_engine import (  # noqa: E402
    CachedSession,
    _exit_epoch_for,
    build_cache,
    load_entry_sessions,
    simulate_sessions,
)

STATE_DIR = RESEARCH_DIR / "state"
CKPT_DIR = STATE_DIR / "checkpoints"
RESULTS_DIR = RESEARCH_DIR / "results"

START_DATE = date(2020, 2, 4)
END_DATE = date(2026, 11, 28)

ALL_HOURS = [f"{h:02d}:00" for h in range(24)]
ALL_EXITS = ALL_HOURS + ["17:30"]
BE_GRID = [3, 5, 6, 8, 10, 12, 14, 15, 16, 18, 20, 22, 25, 30, 35, 40]
TRAIL_ACT_GRID = [3, 5, 6, 8, 10, 12, 14, 15, 16, 18, 20, 22, 25, 30, 35, 40, 45, 50]
TRAIL_OFF_GRID = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20]
DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def scenario_id_for(params: dict) -> str:
    key = json.dumps(params, sort_keys=True)
    return "SCN-" + hashlib.sha1(key.encode()).hexdigest()[:12].upper()


def weekdays_label(mask: int) -> str:
    days = [DAY_NAMES[i] for i in range(7) if (mask >> i) & 1]
    if mask == 127:
        return "All 7 Days"
    if mask == 31:
        return "Mon-Fri"
    if mask == 96:
        return "Sat-Sun"
    return ",".join(days)


def is_valid_time_pair(entry_hhmm: str, exit_hhmm: str) -> tuple[bool, str, float]:
    """Check if (entry, exit) is valid for Delta (17:30 expiry) and compute holding hours."""
    eh, em = map(int, entry_hhmm.split(":"))
    xh, xm = map(int, exit_hhmm.split(":"))
    if entry_hhmm == exit_hhmm:
        return False, "identical_entry_exit", 0.0
    # Delta expiry at 17:30 IST
    exp_min = 17 * 60 + 30
    e_min = eh * 60 + em
    x_min = xh * 60 + xm
    next_day = x_min <= e_min
    dur_min = (x_min + (1440 if next_day else 0)) - e_min
    if e_min < exp_min:
        # Same-day expiry at 17:30
        if next_day or x_min > exp_min:
            return False, "exceeds_same_day_expiry", 0.0
        return True, "same_day", round(dur_min / 60.0, 2)
    else:
        # Entry >= 17:30 -> next-day expiry at 17:30
        if next_day and x_min > exp_min:
            return False, "exceeds_next_day_expiry", 0.0
        return True, "overnight" if next_day else "same_day_evening", round(dur_min / 60.0, 2)


def _eval_entry_worker(args: tuple[str, list[dict]]) -> list[dict]:
    try:
        os.nice(10)
    except OSError:
        pass
    entry_hhmm, configs = args
    sessions = load_entry_sessions(entry_hhmm)
    rows = []
    for cfg in configs:
        t0 = perf_counter()
        mask = cfg["weekday_mask"]
        wset = {i for i in range(7) if (mask >> i) & 1}
        sim = simulate_sessions(
            sessions,
            exit_hhmm=cfg["exit_hhmm"],
            weekdays=wset,
            sl_pct=cfg["sl_pct"],
            tp_pct=cfg["tp_pct"],
            be_enabled=cfg["be_enabled"],
            be_act_usd=cfg["be_act_usd"],
            be_buf_usd=cfg["be_buf_usd"],
            trail_enabled=cfg["trail_enabled"],
            trail_act_usd=cfg["trail_act_usd"],
            trail_off_usd=cfg["trail_off_usd"],
            fee_bps=cfg["fee_bps"],
            slippage_points=cfg["slippage_points"],
        )
        m = compute_metrics(
            sim["pnls_usd"],
            sim["dates"],
            exit_counts=sim["exit_counts"],
            sources=sim["sources"],
            total_fees_usd=sim["total_fees_usd"],
            total_slip_usd=sim["total_slip_usd"],
            be_activations=sim["be_activations"],
            trail_activations=sim["trail_activations"],
            avg_mfe_usd=sim["avg_mfe_usd"],
            avg_mae_usd=sim["avg_mae_usd"],
        )
        sp = split_metrics(sim["pnls_usd"], sim["dates"])
        elapsed_ms = round((perf_counter() - t0) * 1000.0, 2)
        rows.append({
            **cfg,
            **m,
            "train_net_pnl": sp["train"].get("net_pnl_usd", 0.0),
            "train_sharpe": sp["train"].get("sharpe_ratio", 0.0),
            "train_max_dd": sp["train"].get("max_drawdown_usd", 0.0),
            "val_net_pnl": sp["validation"].get("net_pnl_usd", 0.0),
            "val_sharpe": sp["validation"].get("sharpe_ratio", 0.0),
            "val_max_dd": sp["validation"].get("max_drawdown_usd", 0.0),
            "oos_net_pnl": sp["oos"].get("net_pnl_usd", 0.0),
            "oos_sharpe": sp["oos"].get("sharpe_ratio", 0.0),
            "oos_max_dd": sp["oos"].get("max_drawdown_usd", 0.0),
            "delta_era_net_pnl": sp["delta_era"].get("net_pnl_usd", 0.0),
            "delta_era_sharpe": sp["delta_era"].get("sharpe_ratio", 0.0),
            "delta_era_max_dd": sp["delta_era"].get("max_drawdown_usd", 0.0),
            "delta_era_trades": sp["delta_era"].get("total_trades", 0),
            "exec_ms": elapsed_ms,
            "status": "Completed",
        })
    return rows


def _run_batch(configs: list[dict], phase_name: str, max_workers: int = 4) -> pd.DataFrame:
    ckpt_file = CKPT_DIR / f"{phase_name}.parquet"
    if ckpt_file.is_file():
        df_existing = pd.read_parquet(ckpt_file)
        print(f"[{phase_name}] Loaded checkpoint ({len(df_existing)} scenarios)")
        return df_existing

    by_entry: dict[str, list[dict]] = {}
    for cfg in configs:
        by_entry.setdefault(cfg["entry_hhmm"], []).append(cfg)

    t0 = perf_counter()
    all_rows: list[dict] = []
    # Split large single-entry batches into chunks of ~40 configs so workers stay balanced
    tasks: list[tuple[str, list[dict]]] = []
    for entry_h, cfgs in by_entry.items():
        chunk_sz = max(20, len(cfgs) // max_workers + 1) if len(by_entry) < max_workers else len(cfgs)
        for i in range(0, len(cfgs), chunk_sz):
            tasks.append((entry_h, cfgs[i : i + chunk_sz]))

    with ProcessPoolExecutor(max_workers=max_workers) as pool:
        futs = [pool.submit(_eval_entry_worker, t) for t in tasks]
        for idx, fut in enumerate(as_completed(futs), 1):
            all_rows.extend(fut.result())
            if idx % 10 == 0 or idx == len(tasks):
                print(
                    f"[{phase_name}] {idx}/{len(tasks)} chunks ({len(all_rows)} scenarios) "
                    f"in {perf_counter() - t0:.1f}s (RAM {psutil.virtual_memory().percent}%)"
                )

    df = pd.DataFrame(all_rows)
    CKPT_DIR.mkdir(parents=True, exist_ok=True)
    df.to_parquet(ckpt_file, index=False)
    return df


def _make_cfg(
    *,
    phase: str,
    entry_hhmm: str,
    exit_hhmm: str,
    weekday_mask: int = 127,
    sl_pct: float = 50.0,
    tp_pct: float = 50.0,
    be_enabled: bool = False,
    be_act_usd: float = 12.0,
    be_buf_usd: float = 1.0,
    trail_enabled: bool = False,
    trail_act_usd: float = 15.0,
    trail_off_usd: float = 4.0,
    cost_model: str = "base_case",
    fee_bps: float = 3.0,
    slippage_points: float = 10.0,
) -> dict:
    _, hold_kind, hold_hrs = is_valid_time_pair(entry_hhmm, exit_hhmm)
    core = {
        "entry_hhmm": entry_hhmm,
        "exit_hhmm": exit_hhmm,
        "weekday_mask": weekday_mask,
        "sl_pct": sl_pct,
        "tp_pct": tp_pct,
        "be_enabled": be_enabled,
        "be_act_usd": be_act_usd if be_enabled else 0.0,
        "be_buf_usd": be_buf_usd if be_enabled else 0.0,
        "trail_enabled": trail_enabled,
        "trail_act_usd": trail_act_usd if trail_enabled else 0.0,
        "trail_off_usd": trail_off_usd if trail_enabled else 0.0,
        "cost_model": cost_model,
    }
    return {
        "scenario_id": scenario_id_for(core),
        "phase": phase,
        "hold_kind": hold_kind,
        "hold_hours": hold_hrs,
        "weekdays_label": weekdays_label(weekday_mask),
        "enabled_days_count": bin(weekday_mask).count("1"),
        "fee_bps": fee_bps,
        "slippage_points": slippage_points,
        **core,
    }


def validate_parity() -> dict:
    """Validate fast cached path simulator against authoritative btc_straddle.summarize_inr."""
    base_summary_path = RESULTS_DIR / "baseline_results" / "baseline_summary.json"
    auth = {r["name"]: r for r in json.loads(base_summary_path.read_text())}
    sessions = load_entry_sessions("22:00")
    checks = []
    for name, be_en, tr_en, fb, sp in [
        ("baseline_ui_gross", True, True, 0.0, 0.0),
        ("baseline_no_prot_gross", False, False, 0.0, 0.0),
        ("baseline_be_only_gross", True, False, 0.0, 0.0),
        ("baseline_trail_only_gross", False, True, 0.0, 0.0),
        ("baseline_ui_base_costs", True, True, 3.0, 10.0),
    ]:
        sim = simulate_sessions(
            sessions,
            exit_hhmm="17:30",
            be_enabled=be_en,
            be_act_usd=12.0,
            be_buf_usd=1.0,
            trail_enabled=tr_en,
            trail_act_usd=15.0,
            trail_off_usd=4.0,
            fee_bps=fb,
            slippage_points=sp,
        )
        m = compute_metrics(
            sim["pnls_usd"],
            sim["dates"],
            exit_counts=sim["exit_counts"],
            total_fees_usd=sim["total_fees_usd"],
            total_slip_usd=sim["total_slip_usd"],
        )
        a = auth[name]
        checks.append({
            "name": name,
            "auth_trades": a["traded_sessions"],
            "fast_trades": m["total_trades"],
            "auth_net_usd": a["net_pnl_usd"],
            "fast_net_usd": m["net_pnl_usd"],
            "pnl_diff_usd": round(m["net_pnl_usd"] - a["net_pnl_usd"], 2),
            "auth_dd_usd": a["max_drawdown_usd"],
            "fast_dd_usd": m["max_drawdown_usd"],
        })
    parity_path = RESULTS_DIR / "baseline_results" / "parity_validation.json"
    parity_path.write_text(json.dumps(checks, indent=2))
    print("PARITY CHECK:", json.dumps(checks, indent=2))
    return checks


def main() -> None:
    # 0. Build 24h causal path cache if missing
    build_cache(ALL_HOURS, START_DATE, END_DATE, max_workers=4)
    validate_parity()

    # Track invalid time pairs explicitly
    valid_pairs = []
    invalid_pairs = []
    for e in ALL_HOURS:
        for x in ALL_EXITS:
            ok, kind, hrs = is_valid_time_pair(e, x)
            if ok:
                valid_pairs.append((e, x))
            else:
                invalid_pairs.append({"entry_hhmm": e, "exit_hhmm": x, "reason": kind, "status": "Invalid"})
    pd.DataFrame(invalid_pairs).to_parquet(STATE_DIR / "invalid_time_pairs.parquet", index=False)
    print(f"Time pairs: {len(valid_pairs)} valid, {len(invalid_pairs)} invalid")

    # Phase 1: Exhaustive Hourly Time Discovery (all valid pairs x 4 modes x 2 cost models)
    p1_cfgs = []
    modes = [
        ("A_none", False, False),
        ("B_be_only", True, False),
        ("C_trail_only", False, True),
        ("D_both", True, True),
    ]
    for e, x in valid_pairs:
        for _, be_en, tr_en in modes:
            for cname, fb, sp in [("zero_cost", 0.0, 0.0), ("base_case", 3.0, 10.0)]:
                p1_cfgs.append(_make_cfg(
                    phase="Phase1_TimeDiscovery",
                    entry_hhmm=e,
                    exit_hhmm=x,
                    be_enabled=be_en,
                    trail_enabled=tr_en,
                    cost_model=cname,
                    fee_bps=fb,
                    slippage_points=sp,
                ))
    df_p1 = _run_batch(p1_cfgs, "phase_1_time", max_workers=4)

    # Select top time windows from Phase 1 (using train+val under base_case to avoid OOS leakage!)
    p1_base = df_p1[df_p1["cost_model"] == "base_case"].copy()
    p1_base["tv_score"] = (
        p1_base["train_sharpe"].clip(-2, 5) * 0.5
        + p1_base["val_sharpe"].clip(-2, 5) * 0.5
    )
    top_windows_df = (
        p1_base.sort_values(["val_sharpe", "tv_score"], ascending=False)
        .drop_duplicates(["entry_hhmm", "exit_hhmm"])
        .head(10)
    )
    top_windows = list(zip(top_windows_df["entry_hhmm"], top_windows_df["exit_hhmm"]))
    if ("22:00", "17:30") not in top_windows:
        top_windows.append(("22:00", "17:30"))

    # Phase 2: All 127 Weekday Combinations on top windows + baseline
    p2_cfgs = []
    for e, x in top_windows:
        for mask in range(1, 128):
            p2_cfgs.append(_make_cfg(
                phase="Phase2_Weekdays",
                entry_hhmm=e,
                exit_hhmm=x,
                weekday_mask=mask,
                be_enabled=True,
                trail_enabled=True,
                cost_model="base_case",
                fee_bps=3.0,
                slippage_points=10.0,
            ))
    df_p2 = _run_batch(p2_cfgs, "phase_2_weekdays", max_workers=4)

    # Phase 3: Breakeven Optimization (disabled + 16 grid values + $1 fine around top)
    p3_cfgs = []
    for e, x in top_windows[:8] + ([("22:00", "17:30")] if ("22:00", "17:30") not in top_windows[:8] else []):
        for cname, fb, sp in [("zero_cost", 0.0, 0.0), ("base_case", 3.0, 10.0)]:
            p3_cfgs.append(_make_cfg(
                phase="Phase3_Breakeven", entry_hhmm=e, exit_hhmm=x,
                be_enabled=False, trail_enabled=False, cost_model=cname, fee_bps=fb, slippage_points=sp,
            ))
            for be_a in BE_GRID:
                p3_cfgs.append(_make_cfg(
                    phase="Phase3_Breakeven", entry_hhmm=e, exit_hhmm=x,
                    be_enabled=True, be_act_usd=float(be_a), be_buf_usd=1.0,
                    trail_enabled=False, cost_model=cname, fee_bps=fb, slippage_points=sp,
                ))
    df_p3 = _run_batch(p3_cfgs, "phase_3_breakeven", max_workers=4)

    # Phase 4: Trailing Stop-Loss Optimization (18 x 15 = 270 combos on top 5 windows + baseline)
    p4_cfgs = []
    p4_windows = top_windows[:5] + ([("22:00", "17:30")] if ("22:00", "17:30") not in top_windows[:5] else [])
    for e, x in p4_windows:
        p4_cfgs.append(_make_cfg(
            phase="Phase4_TrailingSL", entry_hhmm=e, exit_hhmm=x,
            be_enabled=False, trail_enabled=False, cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
        ))
        for ta in TRAIL_ACT_GRID:
            for to in TRAIL_OFF_GRID:
                p4_cfgs.append(_make_cfg(
                    phase="Phase4_TrailingSL", entry_hhmm=e, exit_hhmm=x,
                    be_enabled=False, trail_enabled=True, trail_act_usd=float(ta), trail_off_usd=float(to),
                    cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
                ))
    df_p4 = _run_batch(p4_cfgs, "phase_4_trailing", max_workers=4)

    # Identify top BE activations & top Trailing pairs from validation Sharpe/PnL
    top_be_acts = (
        df_p3[(df_p3["cost_model"] == "base_case") & (df_p3["be_enabled"])]
        .groupby("be_act_usd")["val_sharpe"].mean().nlargest(5).index.tolist()
    )
    if 12.0 not in top_be_acts:
        top_be_acts.append(12.0)

    top_trail_pairs = (
        df_p4[df_p4["trail_enabled"]]
        .groupby(["trail_act_usd", "trail_off_usd"])["val_sharpe"].mean().nlargest(8).index.tolist()
    )
    if (15.0, 4.0) not in top_trail_pairs:
        top_trail_pairs.append((15.0, 4.0))

    top_masks = (
        df_p2.groupby("weekday_mask")["val_sharpe"].mean().nlargest(6).index.tolist()
    )
    for canonical in (127, 31, 96):
        if canonical not in top_masks:
            top_masks.append(canonical)

    # Phase 5: Joint Parameter Optimization + 200 Random Exploration
    p5_cfgs = []
    for e, x in top_windows[:6]:
        for mask in top_masks:
            for be_a in top_be_acts:
                for ta, to in top_trail_pairs:
                    p5_cfgs.append(_make_cfg(
                        phase="Phase5_Joint", entry_hhmm=e, exit_hhmm=x, weekday_mask=int(mask),
                        be_enabled=True, be_act_usd=float(be_a), be_buf_usd=1.0,
                        trail_enabled=True, trail_act_usd=float(ta), trail_off_usd=float(to),
                        cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
                    ))
    rng = random.Random(42)
    for _ in range(200):
        e, x = rng.choice(valid_pairs)
        mask = rng.randint(1, 127)
        be_en = rng.choice([True, False])
        tr_en = rng.choice([True, False])
        p5_cfgs.append(_make_cfg(
            phase="Phase5_JointRandom", entry_hhmm=e, exit_hhmm=x, weekday_mask=mask,
            be_enabled=be_en, be_act_usd=float(rng.choice(BE_GRID)), be_buf_usd=1.0,
            trail_enabled=tr_en, trail_act_usd=float(rng.choice(TRAIL_ACT_GRID)),
            trail_off_usd=float(rng.choice(TRAIL_OFF_GRID)),
            cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
        ))
    # Deduplicate by scenario_id
    seen_ids = set(df_p1["scenario_id"]).union(df_p2["scenario_id"]).union(df_p3["scenario_id"]).union(df_p4["scenario_id"])
    p5_unique = []
    for c in p5_cfgs:
        if c["scenario_id"] not in seen_ids:
            seen_ids.add(c["scenario_id"])
            p5_unique.append(c)
    df_p5 = _run_batch(p5_unique, "phase_5_joint", max_workers=4)

    # Phase 6: Secondary SL/TP Optimization (30/40/50% x 30/40/50%) on top 12 shortlisted + baseline
    combined_so_far = pd.concat([df_p1, df_p2, df_p3, df_p4, df_p5], ignore_index=True)
    base_only = combined_so_far[combined_so_far["cost_model"] == "base_case"]
    shortlist = (
        base_only[base_only["total_trades"] >= 200]
        .sort_values(["val_sharpe", "val_net_pnl"], ascending=False)
        .drop_duplicates(["entry_hhmm", "exit_hhmm", "weekday_mask", "be_enabled", "be_act_usd", "trail_enabled", "trail_act_usd", "trail_off_usd"])
        .head(12)
    )
    p6_cfgs = []
    for _, row in shortlist.iterrows():
        for sl in (30.0, 40.0, 50.0):
            for tp in (30.0, 40.0, 50.0):
                p6_cfgs.append(_make_cfg(
                    phase="Phase6_SLTP",
                    entry_hhmm=row["entry_hhmm"], exit_hhmm=row["exit_hhmm"],
                    weekday_mask=int(row["weekday_mask"]),
                    sl_pct=sl, tp_pct=tp,
                    be_enabled=bool(row["be_enabled"]), be_act_usd=float(row["be_act_usd"]), be_buf_usd=1.0,
                    trail_enabled=bool(row["trail_enabled"]), trail_act_usd=float(row["trail_act_usd"]),
                    trail_off_usd=float(row["trail_off_usd"]),
                    cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
                ))
    df_p6 = _run_batch(p6_cfgs, "phase_6_sltp", max_workers=4)

    # Phase 7: Fine-Tuning ($1 BE/Trail perturbations + 15m/30m neighboring entries around top 3 entry hours)
    top3_entries = base_only.groupby("entry_hhmm")["val_sharpe"].mean().nlargest(3).index.tolist()
    fine_entries = []
    for eh in top3_entries:
        h = int(eh.split(":")[0])
        for dh, dm in [(-1, 30), (-1, 45), (0, 15), (0, 30), (0, 45)]:
            nh = (h + dh) % 24
            fine_entries.append(f"{nh:02d}:{dm:02d}")
    fine_entries = sorted(set(fine_entries))
    build_cache(fine_entries, START_DATE, END_DATE, max_workers=4)

    p7_cfgs = []
    best_exit = shortlist.iloc[0]["exit_hhmm"]
    for fe in fine_entries:
        for ex in sorted({best_exit, "17:30"}):
            ok, _, _ = is_valid_time_pair(fe, ex)
            if ok:
                p7_cfgs.append(_make_cfg(
                    phase="Phase7_FineTime", entry_hhmm=fe, exit_hhmm=ex,
                    weekday_mask=int(shortlist.iloc[0]["weekday_mask"]),
                    be_enabled=True, be_act_usd=float(shortlist.iloc[0]["be_act_usd"] or 12.0), be_buf_usd=1.0,
                    trail_enabled=True, trail_act_usd=float(shortlist.iloc[0]["trail_act_usd"] or 15.0),
                    trail_off_usd=float(shortlist.iloc[0]["trail_off_usd"] or 4.0),
                    cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
                ))
    # $1 BE/Trail perturbations around top 3 candidates
    for _, row in shortlist.head(3).iterrows():
        for d_be in (-2.0, -1.0, 0.0, 1.0, 2.0):
            for d_ta in (-2.0, -1.0, 0.0, 1.0, 2.0):
                for d_to in (-1.0, -0.5, 0.0, 0.5, 1.0):
                    be_a = max(1.0, float(row["be_act_usd"] or 10.0) + d_be)
                    ta = max(1.0, float(row["trail_act_usd"] or 15.0) + d_ta)
                    to = max(0.5, float(row["trail_off_usd"] or 4.0) + d_to)
                    p7_cfgs.append(_make_cfg(
                        phase="Phase7_FineParams", entry_hhmm=row["entry_hhmm"], exit_hhmm=row["exit_hhmm"],
                        weekday_mask=int(row["weekday_mask"]),
                        be_enabled=bool(row["be_enabled"]), be_act_usd=be_a, be_buf_usd=1.0,
                        trail_enabled=bool(row["trail_enabled"]), trail_act_usd=ta, trail_off_usd=to,
                        cost_model="base_case", fee_bps=3.0, slippage_points=10.0,
                    ))
    df_p7 = _run_batch(p7_cfgs, "phase_7_finetune", max_workers=4)

    # Save master dataset
    all_df = pd.concat([df_p1, df_p2, df_p3, df_p4, df_p5, df_p6, df_p7], ignore_index=True)
    all_df = all_df.drop_duplicates(subset=["scenario_id"], keep="first")
    all_df.to_parquet(RESULTS_DIR / "all_scenarios.parquet", index=False)
    all_df.to_csv(RESULTS_DIR / "all_scenarios.csv.gz", index=False, compression="gzip")
    print(f"ALL PHASES 1-7 COMPLETE! Total unique scenarios: {len(all_df)}")


if __name__ == "__main__":
    main()
