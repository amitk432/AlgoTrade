"""Phase 9: Generate Charts, Master Excel Workbook (xlsxwriter), Offline HTML/MD Reports & Run Manifest."""
from __future__ import annotations

import base64
import json
import platform
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
import xlsxwriter  # noqa: E402

RESEARCH_DIR = Path(__file__).resolve().parents[1]
RESULTS_DIR = RESEARCH_DIR / "results"
VAL_DIR = RESULTS_DIR / "validation_results"
REPORTS_DIR = RESEARCH_DIR / "reports"
CHARTS_DIR = RESEARCH_DIR / "charts"
STATE_DIR = RESEARCH_DIR / "state"


def _save_chart(fig, name: str) -> Path:
    CHARTS_DIR.mkdir(parents=True, exist_ok=True)
    path = CHARTS_DIR / f"{name}.png"
    fig.tight_layout()
    fig.savefig(path, dpi=140, bbox_inches="tight")
    plt.close(fig)
    return path


def generate_charts(
    scored_base: pd.DataFrame,
    recs: dict,
    cost_sens: pd.DataFrame,
) -> list[Path]:
    paths: list[Path] = []
    plt.rcParams.update({"axes.edgecolor": "#cbd5e1", "axes.linewidth": 0.8, "font.size": 9})

    # 1 & 2. Entry vs Exit Heatmaps (Phase 1 base_case, Mode D_both or best mode)
    p1 = scored_base[scored_base["phase"] == "Phase1_TimeDiscovery"]
    if not p1.empty:
        best_p1 = p1.groupby(["entry_hhmm", "exit_hhmm"])[["net_pnl_usd", "sharpe_ratio"]].max().reset_index()
        piv_pnl = best_p1.pivot(index="entry_hhmm", columns="exit_hhmm", values="net_pnl_usd")
        piv_sh = best_p1.pivot(index="entry_hhmm", columns="exit_hhmm", values="sharpe_ratio")

        for piv, title, fname, cmap in [
            (piv_pnl, "Entry vs Exit Time — Best Net P&L (USD, Base Costs)", "01_entry_exit_net_pnl_heatmap", "RdYlGn"),
            (piv_sh, "Entry vs Exit Time — Best Sharpe Ratio (Base Costs)", "02_entry_exit_sharpe_heatmap", "RdYlGn"),
        ]:
            fig, ax = plt.subplots(figsize=(11, 7))
            im = ax.imshow(piv.fillna(0).values, aspect="auto", cmap=cmap)
            ax.set_xticks(range(len(piv.columns)))
            ax.set_xticklabels(piv.columns, rotation=45, ha="right", fontsize=7)
            ax.set_yticks(range(len(piv.index)))
            ax.set_yticklabels(piv.index, fontsize=7)
            ax.set_xlabel("Exit Time (IST)")
            ax.set_ylabel("Entry Time (IST)")
            ax.set_title(title)
            fig.colorbar(im, ax=ax, shrink=0.8)
            paths.append(_save_chart(fig, fname))

    # 3. Breakeven Activation Curve
    p3 = scored_base[scored_base["phase"] == "Phase3_Breakeven"]
    if not p3.empty:
        be_agg = p3.groupby("be_act_usd")[["net_pnl_usd", "max_drawdown_usd"]].mean().reset_index()
        fig, ax1 = plt.subplots(figsize=(9, 4.5))
        ax1.plot(be_agg["be_act_usd"], be_agg["net_pnl_usd"], marker="o", color="#2563eb", label="Avg Net P&L (USD)")
        ax1.set_xlabel("Breakeven Activation (USD, Buffer=$1 + Fees)")
        ax1.set_ylabel("Avg Net P&L (USD)", color="#2563eb")
        ax2 = ax1.twinx()
        ax2.plot(be_agg["be_act_usd"], be_agg["max_drawdown_usd"], marker="s", linestyle="--", color="#ef4444", label="Avg Max DD (USD)")
        ax2.set_ylabel("Avg Max DD (USD)", color="#ef4444")
        ax1.set_title("Breakeven Activation vs Net P&L and Max Drawdown (Base Costs)")
        paths.append(_save_chart(fig, "03_breakeven_activation_curve"))

    # 4. Trailing SL Heatmap
    p4 = scored_base[(scored_base["phase"] == "Phase4_TrailingSL") & (scored_base["trail_enabled"])]
    if not p4.empty:
        tr_agg = p4.groupby(["trail_act_usd", "trail_off_usd"])["sharpe_ratio"].mean().reset_index()
        piv_tr = tr_agg.pivot(index="trail_act_usd", columns="trail_off_usd", values="sharpe_ratio")
        fig, ax = plt.subplots(figsize=(10, 6))
        im = ax.imshow(piv_tr.fillna(0).values, aspect="auto", cmap="RdYlGn")
        ax.set_xticks(range(len(piv_tr.columns)))
        ax.set_xticklabels(piv_tr.columns, rotation=45, ha="right")
        ax.set_yticks(range(len(piv_tr.index)))
        ax.set_yticklabels(piv_tr.index)
        ax.set_xlabel("Trailing Offset (USD)")
        ax.set_ylabel("Trailing Activation (USD)")
        ax.set_title("Trailing SL Activation vs Offset — Avg Sharpe Ratio (Base Costs)")
        fig.colorbar(im, ax=ax, shrink=0.8)
        paths.append(_save_chart(fig, "04_trailing_sl_heatmap"))

    # 5. Equity Curves: Top Candidates vs Baseline
    eq_dir = RESULTS_DIR / "equity_curves"
    fig, ax = plt.subplots(figsize=(11, 5.5))
    for label in ["A_Best_Overall_Balanced", "B_Maximum_Profit", "C_Capital_Preservation", "E_Best_Risk_Adjusted", "Baseline_UI_Current"]:
        f = eq_dir / f"{label}.parquet"
        if f.is_file():
            edf = pd.read_parquet(f)
            ax.plot(pd.to_datetime(edf["date"]), edf["equity_usd"], label=label, linewidth=1.6)
    ax.axhline(100.0, color="#64748b", linestyle=":", linewidth=1)
    ax.set_title("Cumulative Equity Curves ($100 Fixed Capital, Base Costs 3bps + 10pts)")
    ax.set_xlabel("Date")
    ax.set_ylabel("Equity (USD)")
    ax.legend(fontsize=8)
    paths.append(_save_chart(fig, "05_equity_curves_vs_baseline"))

    # 6. Cost Sensitivity Comparison
    if not cost_sens.empty:
        sub = cost_sens[cost_sens["strategy"].isin(["A_Best_Overall_Balanced", "B_Maximum_Profit", "C_Capital_Preservation", "Baseline_UI_Current"])]
        piv_c = sub.pivot(index="cost_model", columns="strategy", values="net_pnl_usd")
        order = [c for c in ["zero_cost", "base_case", "moderate_friction", "high_friction", "adverse_sl_friction"] if c in piv_c.index]
        piv_c = piv_c.loc[order]
        fig, ax = plt.subplots(figsize=(10, 5))
        piv_c.plot(kind="bar", ax=ax)
        ax.axhline(0, color="#0f172a", linewidth=0.8)
        ax.set_title("Transaction Cost Sensitivity — Net P&L (USD)")
        ax.set_ylabel("Net P&L (USD)")
        ax.tick_params(axis="x", rotation=20)
        paths.append(_save_chart(fig, "06_cost_sensitivity"))

    # 7. Pareto Frontier: Net P&L vs Max Drawdown
    fig, ax = plt.subplots(figsize=(9, 5.5))
    sample = scored_base[scored_base["total_trades"] >= 200]
    ax.scatter(sample["max_drawdown_usd"], sample["net_pnl_usd"], alpha=0.35, s=12, color="#3b82f6", label="All Valid Scenarios")
    for k, r in recs.items():
        m = r["metrics_base_case"]
        ax.scatter(m["max_drawdown_usd"], m["net_pnl_usd"], s=60, marker="*", label=k)
    ax.axhline(0, color="#64748b", linestyle="--", linewidth=0.8)
    ax.set_title("Pareto Frontier: Net P&L vs Max Drawdown (Base Costs)")
    ax.set_xlabel("Max Drawdown (USD)")
    ax.set_ylabel("Net P&L (USD)")
    ax.legend(fontsize=7, ncol=2)
    paths.append(_save_chart(fig, "07_pareto_frontier_pnl_vs_dd"))

    # 8. Train vs Validation vs OOS Net P&L
    names = [k for k in recs.keys()][:8]
    tr_v = [recs[k]["metrics_base_case"]["net_pnl_usd"] - recs[k]["metrics_base_case"]["val_net_pnl"] - recs[k]["metrics_base_case"]["oos_net_pnl"] for k in names]
    va_v = [recs[k]["metrics_base_case"]["val_net_pnl"] for k in names]
    oo_v = [recs[k]["metrics_base_case"]["oos_net_pnl"] for k in names]
    x = np.arange(len(names))
    w = 0.25
    fig, ax = plt.subplots(figsize=(11, 5))
    ax.bar(x - w, tr_v, width=w, label="Train (60%)")
    ax.bar(x, va_v, width=w, label="Validation (20%)")
    ax.bar(x + w, oo_v, width=w, label="OOS Holdout (20%)")
    ax.set_xticks(x)
    ax.set_xticklabels(names, rotation=25, ha="right", fontsize=8)
    ax.axhline(0, color="#0f172a", linewidth=0.8)
    ax.set_title("Chronological Partition Performance (Train / Validation / Untouched OOS)")
    ax.set_ylabel("Net P&L (USD)")
    ax.legend()
    paths.append(_save_chart(fig, "08_train_val_oos_comparison"))

    return paths


def _write_df_sheet(wb, name: str, df: pd.DataFrame, header_fmt, num_fmt, money_fmt, pct_fmt) -> None:
    ws = wb.add_worksheet(name[:31])
    ws.freeze_panes(1, 0)
    if df.empty:
        ws.write(0, 0, "No records", header_fmt)
        return
    cols = [str(c) for c in df.columns]
    for c_idx, col in enumerate(cols):
        ws.write(0, c_idx, col, header_fmt)
        width = min(32, max(12, len(str(col)) + 3))
        ws.set_column(c_idx, c_idx, width)
    ws.autofilter(0, 0, len(df), len(cols) - 1)

    for r_idx, row in enumerate(df.itertuples(index=False), 1):
        for c_idx, val in enumerate(row):
            cname = cols[c_idx].lower()
            if pd.isna(val):
                ws.write(r_idx, c_idx, "")
            elif isinstance(val, (bool, np.bool_)):
                ws.write(r_idx, c_idx, bool(val))
            elif isinstance(val, (int, float, np.integer, np.floating)):
                v = float(val)
                if "usd" in cname or "pnl" in cname or "profit" in cname or "loss" in cname or "dd" in cname or "drawdown" in cname or "var" in cname:
                    ws.write_number(r_idx, c_idx, v, money_fmt)
                elif "pct" in cname or "rate" in cname or "roi" in cname:
                    ws.write_number(r_idx, c_idx, v, num_fmt)
                else:
                    ws.write_number(r_idx, c_idx, v, num_fmt)
            else:
                ws.write_string(r_idx, c_idx, str(val)[:250])


def build_excel_workbook(
    scored_base: pd.DataFrame,
    scored_all: pd.DataFrame,
    recs: dict,
    cost_sens: pd.DataFrame,
    regimes: pd.DataFrame,
    wf: pd.DataFrame,
    mc: pd.DataFrame,
    margin_df: pd.DataFrame,
    monthly_df: pd.DataFrame,
    yearly_df: pd.DataFrame,
    audit_report: dict,
    chart_paths: list[Path],
) -> Path:
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)
    xlsx_path = REPORTS_DIR / "BTC_Straddle_Optimization_Master_Report.xlsx"
    wb = xlsxwriter.Workbook(str(xlsx_path), {"nan_inf_to_errors": True})

    title_fmt = wb.add_format({"bold": True, "font_size": 15, "font_color": "#0f172a"})
    h2_fmt = wb.add_format({"bold": True, "font_size": 11, "font_color": "#1e3a8a"})
    header_fmt = wb.add_format({"bold": True, "bg_color": "#1e293b", "font_color": "#ffffff", "border": 1})
    num_fmt = wb.add_format({"num_format": "#,##0.00"})
    money_fmt = wb.add_format({"num_format": "$#,##0.00;-$#,##0.00;$0.00"})
    pct_fmt = wb.add_format({"num_format": "0.00%"})

    # 1. Executive Dashboard
    dash = wb.add_worksheet("Executive Dashboard")
    dash.write(0, 0, "BTC ATM Short Straddle Optimization — Executive Dashboard", title_fmt)
    dash.write(1, 0, f"Historical Period: 2020-02-04 to 2026-11-28 | Capital: $100 | Lots: 100 | Base Costs: 3 bps + 10 pts | Generated: {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}")
    dash.write(3, 0, "Top Recommended Strategies vs Current Baseline", h2_fmt)

    rec_rows = []
    for name, info in recs.items():
        u = info["ui_parameters"]
        m = info["metrics_base_case"]
        rec_rows.append({
            "Strategy Profile": name,
            "Scenario ID": info["scenario_id"],
            "Entry (IST)": u["entry_time"],
            "Exit (IST)": u["exit_time"] or "17:30 exp",
            "Weekdays": u["weekdays_label"],
            "BE Enabled": u["breakeven_enabled"],
            "BE Act ($)": float(u["breakeven_activation_usd"]),
            "Trail Enabled": u["trailing_sl_enabled"],
            "Trail Act ($)": float(u["trailing_activation_usd"]),
            "Trail Off ($)": float(u["trailing_offset_usd"]),
            "Net PnL ($)": m["net_pnl_usd"],
            "Gross PnL ($)": m["gross_pnl_usd"],
            "Max DD ($)": m["max_drawdown_usd"],
            "Trades": m["total_trades"],
            "Win Rate %": m["win_rate_pct"],
            "Sharpe": m["sharpe_ratio"],
            "OOS Net ($)": m["oos_net_pnl"],
            "Delta Era Net ($)": m["delta_era_net_pnl"],
            "Composite Score": m["composite_score"],
        })
    rec_df = pd.DataFrame(rec_rows)
    for c_idx, col in enumerate(rec_df.columns):
        dash.write(4, c_idx, col, header_fmt)
        dash.set_column(c_idx, c_idx, max(13, len(col) + 2))
    for r_idx, row in enumerate(rec_df.itertuples(index=False), 5):
        for c_idx, val in enumerate(row):
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                dash.write_number(r_idx, c_idx, float(val), money_fmt if "($)" in rec_df.columns[c_idx] or "Net" in rec_df.columns[c_idx] or "DD" in rec_df.columns[c_idx] else num_fmt)
            else:
                dash.write(r_idx, c_idx, str(val))

    if len(chart_paths) >= 2:
        dash.insert_image(len(rec_df) + 7, 0, str(chart_paths[4]), {"x_scale": 0.65, "y_scale": 0.65})
        dash.insert_image(len(rec_df) + 7, 9, str(chart_paths[5]), {"x_scale": 0.65, "y_scale": 0.65})

    # 2..N Worksheets
    _write_df_sheet(wb, "Recommended Strategies", rec_df, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "All Scenarios", scored_all, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Top 100 Overall", scored_base.sort_values("composite_score", ascending=False).head(100), header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Top 100 Net Profit", scored_base.sort_values("net_pnl_usd", ascending=False).head(100), header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Top 100 Low Drawdown", scored_base[scored_base["net_pnl_usd"] > 0].sort_values("max_drawdown_usd", ascending=True).head(100), header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Top 100 Risk Adjusted", scored_base.sort_values("sharpe_ratio", ascending=False).head(100), header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Top 100 Consistency", scored_base.sort_values(["profitable_months_pct", "stability_r2"], ascending=False).head(100), header_fmt, num_fmt, money_fmt, pct_fmt)

    _write_df_sheet(wb, "Entry Exit Analysis", scored_base[scored_base["phase"] == "Phase1_TimeDiscovery"], header_fmt, num_fmt, money_fmt, pct_fmt)
    p1_piv = scored_base[scored_base["phase"] == "Phase1_TimeDiscovery"].groupby(["entry_hhmm", "exit_hhmm"])["net_pnl_usd"].max().unstack().reset_index()
    _write_df_sheet(wb, "Entry Exit Heatmap", p1_piv, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Breakeven Analysis", scored_base[scored_base["phase"] == "Phase3_Breakeven"], header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Trailing SL Analysis", scored_base[scored_base["phase"] == "Phase4_TrailingSL"], header_fmt, num_fmt, money_fmt, pct_fmt)
    p4_piv = scored_base[(scored_base["phase"] == "Phase4_TrailingSL") & (scored_base["trail_enabled"])].groupby(["trail_act_usd", "trail_off_usd"])["sharpe_ratio"].mean().unstack().reset_index()
    _write_df_sheet(wb, "Trailing SL Heatmap", p4_piv, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Combined Protection", scored_base[scored_base["phase"] == "Phase5_Joint"], header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "127 Day Combinations", scored_base[scored_base["phase"] == "Phase2_Weekdays"], header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "SL TP Analysis", scored_base[scored_base["phase"] == "Phase6_SLTP"], header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Baseline Comparison", rec_df[rec_df["Strategy Profile"].isin(["A_Best_Overall_Balanced", "B_Maximum_Profit", "C_Capital_Preservation", "Baseline_UI_Current"])], header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Monthly Performance", monthly_df, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Yearly Performance", yearly_df, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Market Regime Analysis", regimes, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Out of Sample", rec_df[["Strategy Profile", "Net PnL ($)", "OOS Net ($)", "Delta Era Net ($)", "Sharpe", "Max DD ($)"]], header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Walk Forward", wf, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Cost Sensitivity", cost_sens, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Monte Carlo & Risk", mc, header_fmt, num_fmt, money_fmt, pct_fmt)
    _write_df_sheet(wb, "Margin Feasibility", margin_df, header_fmt, num_fmt, money_fmt, pct_fmt)

    # Top Strategy Trade Ledger
    top_ledger_file = RESULTS_DIR / "trade_ledgers" / "A_Best_Overall_Balanced.parquet"
    if top_ledger_file.is_file():
        _write_df_sheet(wb, "Top Strategy Trade Ledger", pd.read_parquet(top_ledger_file), header_fmt, num_fmt, money_fmt, pct_fmt)

    # Historical Data Coverage
    arch_rows = [{"Archive": k, **{ak: str(av) for ak, av in v.items()}} for k, v in audit_report.get("archives", {}).items()]
    _write_df_sheet(wb, "Historical Data Coverage", pd.DataFrame(arch_rows), header_fmt, num_fmt, money_fmt, pct_fmt)

    # Scenario Coverage
    cov_rows = scored_all.groupby("phase").size().reset_index(name="completed_scenarios")
    _write_df_sheet(wb, "Scenario Coverage", cov_rows, header_fmt, num_fmt, money_fmt, pct_fmt)

    wb.close()
    print(f"Excel workbook saved: {xlsx_path}")
    return xlsx_path


def build_reports_and_manifest(
    scored_base: pd.DataFrame,
    scored_all: pd.DataFrame,
    recs: dict,
    cost_sens: pd.DataFrame,
    mc: pd.DataFrame,
    margin_df: pd.DataFrame,
    chart_paths: list[Path],
    audit_report: dict,
) -> None:
    best = recs["A_Best_Overall_Balanced"]
    base = recs.get("Baseline_UI_Current")
    bm = best["metrics_base_case"]
    bu = best["ui_parameters"]

    md_lines = [
        "# BTC ATM Short Straddle Optimization — Final Research Report",
        "",
        f"**Generated:** {datetime.now(UTC).isoformat()}  ",
        "**Historical Period:** 2020-02-04 to 2026-11-28 (2,488 calendar days)  ",
        "**Fixed Sizing:** $100 Capital | 100 Lots per leg (0.1 BTC) | Fixed Lot (No Compounding)  ",
        f"**Total Unique Scenarios Evaluated:** {len(scored_all):,} ({len(scored_base):,} Base-Case Cost + {len(scored_all) - len(scored_base):,} Zero-Cost)  ",
        "",
        "## 1. Executive Summary & Baseline Comparison",
        "",
        f"- **Best Overall Balanced Strategy (`{best['scenario_id']}`):** Entry **{bu['entry_time']} IST**, Exit **{bu['exit_time'] or '17:30 IST expiry'}**, Days **{bu['weekdays_label']}**, SL **{bu['stop_loss']['value']}%**, TP **{bu['take_profit']['value']}%**, Breakeven **{'Enabled ($' + bu['breakeven_activation_usd'] + ' / +$1)' if bu['breakeven_enabled'] else 'Disabled'}**, Trailing SL **{'Enabled ($' + bu['trailing_activation_usd'] + ' / -$' + bu['trailing_offset_usd'] + ')' if bu['trailing_sl_enabled'] else 'Disabled'}**.",
        f"- **Performance (Base Costs 3 bps + 10 pts):** Net P&L **${bm['net_pnl_usd']:,.2f}** (Gross ${bm['gross_pnl_usd']:,.2f}), Max DD **${bm['max_drawdown_usd']:,.2f}**, Win Rate **{bm['win_rate_pct']}%**, Sharpe **{bm['sharpe_ratio']}**, Profitable Months **{bm['profitable_months_pct']}%**, OOS Net P&L **${bm['oos_net_pnl']:,.2f}**, Delta-Era Net P&L **${bm['delta_era_net_pnl']:,.2f}**.",
    ]
    if base is not None:
        bsm = base["metrics_base_case"]
        md_lines.append(
            f"- **Current UI Baseline (`22:00 -> 17:30`, All 7 days, BE $12/$1, Trail $15/$4):** Gross **${bsm['gross_pnl_usd']:,.2f}**, Net after Base Costs **${bsm['net_pnl_usd']:,.2f}**, Max DD **${bsm['max_drawdown_usd']:,.2f}**, Sharpe **{bsm['sharpe_ratio']}**."
        )

    md_lines += [
        "",
        "## 2. Recommended Strategy Profiles (Base Case Costs: 3 bps + 10 pts)",
        "",
        "| Profile | Entry | Exit | Days | BE | Trail | Net P&L | Max DD | Sharpe | OOS Net | Delta Era Net |",
        "|---|---|---|---|---|---|---:|---:|---:|---:|---:|",
    ]
    for k, info in recs.items():
        u = info["ui_parameters"]
        m = info["metrics_base_case"]
        be_s = f"${u['breakeven_activation_usd']}" if u["breakeven_enabled"] else "Off"
        tr_s = f"${u['trailing_activation_usd']}/-${u['trailing_offset_usd']}" if u["trailing_sl_enabled"] else "Off"
        md_lines.append(
            f"| {k} | {u['entry_time']} | {u['exit_time'] or '17:30'} | {u['weekdays_label']} | {be_s} | {tr_s} | ${m['net_pnl_usd']:,.2f} | ${m['max_drawdown_usd']:,.2f} | {m['sharpe_ratio']} | ${m['oos_net_pnl']:,.2f} | ${m['delta_era_net_pnl']:,.2f} |"
        )

    md_path = REPORTS_DIR / "BTC_Straddle_Research_Report.md"
    md_path.write_text("\n".join(md_lines))

    # Offline HTML Report with embedded base64 PNG charts
    img_tags = []
    for p in chart_paths:
        b64 = base64.b64encode(p.read_bytes()).decode("ascii")
        img_tags.append(f'<div class="card"><h3>{p.stem}</h3><img src="data:image/png;base64,{b64}" alt="{p.stem}" /></div>')

    table_rows = "".join(
        f"<tr><td>{k}</td><td>{v['ui_parameters']['entry_time']}</td><td>{v['ui_parameters']['exit_time'] or '17:30'}</td>"
        f"<td>{v['ui_parameters']['weekdays_label']}</td>"
        f"<td>{'$' + v['ui_parameters']['breakeven_activation_usd'] if v['ui_parameters']['breakeven_enabled'] else 'Off'}</td>"
        f"<td>{'$' + v['ui_parameters']['trailing_activation_usd'] + ' / -$' + v['ui_parameters']['trailing_offset_usd'] if v['ui_parameters']['trailing_sl_enabled'] else 'Off'}</td>"
        f"<td>${v['metrics_base_case']['net_pnl_usd']:,.2f}</td><td>${v['metrics_base_case']['max_drawdown_usd']:,.2f}</td>"
        f"<td>{v['metrics_base_case']['sharpe_ratio']}</td><td>${v['metrics_base_case']['oos_net_pnl']:,.2f}</td>"
        f"<td>${v['metrics_base_case']['delta_era_net_pnl']:,.2f}</td></tr>"
        for k, v in recs.items()
    )
    html = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>BTC ATM Straddle Optimization Report</title>
<style>
body{{font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;margin:2rem auto;max-width:1200px;color:#0f172a;background:#f8fafc;padding:0 1rem}}
.card{{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:1.25rem;margin-bottom:1.5rem}}
table{{width:100%;border-collapse:collapse;font-size:13px}}th,td{{padding:8px 10px;border-bottom:1px solid #e2e8f0;text-align:left}}
th{{background:#1e293b;color:#fff}}img{{max-width:100%;height:auto}}
</style></head><body>
<h1>BTC ATM Short Straddle Optimization — Master Research Report</h1>
<p>Period: 2020-02-04 to 2026-11-28 | Fixed Capital: $100 | Lots: 100 | Unique Scenarios: {len(scored_all):,}</p>
<div class="card"><h2>Recommended Strategies vs Baseline (Base Costs: 3 bps + 10 pts)</h2>
<table><thead><tr><th>Profile</th><th>Entry</th><th>Exit</th><th>Days</th><th>BE</th><th>Trail</th><th>Net P&L</th><th>Max DD</th><th>Sharpe</th><th>OOS Net</th><th>Delta Era Net</th></tr></thead>
<tbody>{table_rows}</tbody></table></div>
{''.join(img_tags)}
</body></html>"""
    html_path = REPORTS_DIR / "BTC_Straddle_Research_Report.html"
    html_path.write_text(html)

    # Reproducibility Manifest
    try:
        git_hash = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    except Exception:
        git_hash = "unknown"
    manifest = {
        "run_id": f"RUN-{datetime.now(UTC).strftime('%Y%m%d-%H%M%S')}",
        "git_commit": git_hash,
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "os": platform.platform(),
        "python": sys.version.split()[0],
        "historical_period": {"start_date": "2020-02-04", "end_date": "2026-11-28"},
        "total_unique_scenarios": int(len(scored_all)),
        "base_case_scenarios": int(len(scored_base)),
        "phases": scored_all.groupby("phase").size().to_dict(),
        "hardware": audit_report.get("hardware", {}),
    }
    (STATE_DIR / "run_manifest.json").write_text(json.dumps(manifest, indent=2))
    print(f"Reports & manifest written to {REPORTS_DIR}")


def main() -> None:
    scored_all = pd.read_parquet(RESULTS_DIR / "all_scenarios_scored.parquet")
    scored_base = scored_all[scored_all["cost_model"] == "base_case"].copy()
    recs = json.loads((REPORTS_DIR / "recommended_strategies.json").read_text())
    cost_sens = pd.read_parquet(VAL_DIR / "cost_sensitivity.parquet")
    regimes = pd.read_parquet(VAL_DIR / "regime_analysis.parquet")
    wf = pd.read_parquet(VAL_DIR / "walk_forward.parquet")
    mc = pd.read_parquet(VAL_DIR / "monte_carlo.parquet")
    margin_df = pd.read_parquet(VAL_DIR / "margin_feasibility.parquet")
    monthly_df = pd.read_parquet(RESULTS_DIR / "monthly_results" / "monthly_breakdown.parquet")
    yearly_df = pd.read_parquet(RESULTS_DIR / "monthly_results" / "yearly_breakdown.parquet")
    audit_report = json.loads((RESULTS_DIR / "data_audit_report.json").read_text())

    charts = generate_charts(scored_base, recs, cost_sens)
    build_excel_workbook(
        scored_base, scored_all, recs, cost_sens, regimes, wf, mc, margin_df, monthly_df, yearly_df, audit_report, charts
    )
    build_reports_and_manifest(scored_base, scored_all, recs, cost_sens, mc, margin_df, charts, audit_report)


if __name__ == "__main__":
    main()
