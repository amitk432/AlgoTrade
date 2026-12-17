"""Render wide, infographic-style executive PNGs from sanitized aggregate summaries."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt

COLOURS = {
    "passed": "#10b981",
    "failed": "#ef4444",
    "skipped": "#64748b",
    "blocked": "#d97706",
    "flaky": "#f59e0b",
    "not_executed": "#cbd5e1",
}
BG = "#f8fafc"
INK = "#0f172a"
MUTED = "#475569"


def _top_consolidated(groups: dict, limit: int = 12, rest_label: str = "Other Suites") -> dict:
    if len(groups) <= limit:
        return groups
    ranked = sorted(
        groups.items(),
        key=lambda item: (
            int(item[1].get("failed", 0)) > 0,
            sum(int(v) for v in item[1].values()),
            item[0],
        ),
        reverse=True,
    )
    kept = dict(ranked[: limit - 1])
    rest: dict[str, int] = {}
    for _, counts in ranked[limit - 1 :]:
        for k, v in counts.items():
            rest[k] = rest.get(k, 0) + int(v)
    if sum(rest.values()) > 0:
        kept[f"{rest_label} ({len(ranked) - (limit - 1)})"] = rest
    return kept


def distribution_overview(path: Path, result: dict) -> None:
    counts = result.get("counts", {})
    total_exec = int(result.get("executed") or 0)
    if not counts or sum(int(v) for v in counts.values()) == 0:
        return

    fig, (ax_donut, ax_bar) = plt.subplots(
        1, 2, figsize=(10.5, 3.2), gridspec_kw={"width_ratios": [1, 1.55]}, layout="constrained", facecolor=BG
    )
    fig.patch.set_facecolor(BG)

    ring_keys = ["passed", "flaky", "failed", "skipped", "blocked", "not_executed"]
    ring_vals = [int(counts.get(k, 0)) for k in ring_keys if int(counts.get(k, 0)) > 0]
    ring_cols = [COLOURS[k] for k in ring_keys if int(counts.get(k, 0)) > 0]
    ring_lbls = [f"{k.replace('_', ' ').title()} ({counts[k]})" for k in ring_keys if int(counts.get(k, 0)) > 0]
    if not ring_vals:
        plt.close(fig)
        return

    wedges, _ = ax_donut.pie(
        ring_vals,
        colors=ring_cols,
        startangle=90,
        counterclock=False,
        wedgeprops={"width": 0.36, "edgecolor": BG, "linewidth": 2},
    )
    pct = result.get("pass_percent")
    center_pct = f"{pct:.1f}%" if isinstance(pct, (int, float)) else "—"
    ax_donut.text(0, 0.08, center_pct, ha="center", va="center", fontsize=17, fontweight="bold", color=INK)
    ax_donut.text(0, -0.22, f"{total_exec} Executed", ha="center", va="center", fontsize=9, color=MUTED)
    ax_donut.set_title("Pass Rate Infographic", color=INK, fontweight="bold", fontsize=11, pad=8)
    ax_donut.legend(wedges, ring_lbls, loc="lower center", bbox_to_anchor=(0.5, -0.18), ncol=2, frameon=False, fontsize=8)

    browsers = result.get("grouped", {}).get("browser", {})
    if browsers:
        labels = list(browsers)
        left = [0] * len(labels)
        ax_bar.set_facecolor(BG)
        for status, colour in COLOURS.items():
            vals = [int(browsers[b].get(status, 0)) for b in labels]
            if any(vals):
                ax_bar.barh(labels, vals, left=left, color=colour, height=0.56, label=status.replace("_", " ").title())
                left = [a + b for a, b in zip(left, vals, strict=True)]
        for y, total in enumerate(left):
            ax_bar.text(total + max(1, max(left) * 0.018), y, str(total), va="center", fontsize=8.5, fontweight="bold", color=INK)
        ax_bar.set_xlim(right=max(left) * 1.14 if left else 1)
        ax_bar.invert_yaxis()
        ax_bar.set_title("Cross-Browser E2E Matrix", loc="left", color=INK, fontweight="bold", fontsize=11, pad=8)
        ax_bar.legend(fontsize=8, loc="lower right", frameon=False)
    else:
        labels = [k.replace("_", " ").title() for k in counts if int(counts[k]) > 0]
        vals = [int(counts[k]) for k in counts if int(counts[k]) > 0]
        cols = [COLOURS[k] for k in counts if int(counts[k]) > 0]
        ax_bar.set_facecolor(BG)
        bars = ax_bar.barh(labels, vals, color=cols, height=0.56)
        for bar, v in zip(bars, vals, strict=True):
            ax_bar.text(v + max(1, max(vals) * 0.02), bar.get_y() + bar.get_height() / 2, str(v), va="center", fontsize=9, fontweight="bold", color=INK)
        ax_bar.set_xlim(right=max(vals) * 1.14 if vals else 1)
        ax_bar.invert_yaxis()
        ax_bar.set_title("Execution Status Counts", loc="left", color=INK, fontweight="bold", fontsize=11, pad=8)

    ax_bar.spines[["top", "right"]].set_visible(False)
    ax_bar.tick_params(colors=MUTED, labelsize=8.5)
    fig.savefig(path, dpi=150, facecolor=BG, bbox_inches="tight", pad_inches=0.18)
    plt.close(fig)


def horizontal(path: Path, title: str, groups: dict, *, limit: int = 12, rest_label: str = "Other Suites") -> None:
    if not groups:
        return
    compact = _top_consolidated(groups, limit=limit, rest_label=rest_label)
    labels = list(compact)
    fig, axis = plt.subplots(figsize=(10.5, max(2.4, len(labels) * 0.34 + 1.0)), layout="constrained", facecolor=BG)
    axis.set_facecolor(BG)
    left = [0] * len(labels)
    for status, colour in COLOURS.items():
        counts = [int(compact[label].get(status, 0)) for label in labels]
        if any(counts):
            axis.barh(labels, counts, left=left, color=colour, height=0.62, label=status.replace("_", " ").title())
            left = [before + count for before, count in zip(left, counts, strict=True)]
    if not left or max(left) == 0:
        plt.close(fig)
        return
    for y, label in enumerate(labels):
        total = left[y]
        failed = int(compact[label].get("failed", 0))
        note = f"{total}" if failed == 0 else f"{total} ({failed} failed)"
        axis.text(total + max(1, max(left) * 0.015), y, note, va="center", fontsize=8.5, fontweight="bold", color=INK if failed == 0 else COLOURS["failed"])
    axis.set_xlim(right=max(left) * 1.16)
    axis.invert_yaxis()
    axis.set_title(title, loc="left", color=INK, fontweight="bold", fontsize=11)
    axis.set_xlabel("Test Cases", color=MUTED, fontsize=9)
    axis.legend(fontsize=8, loc="lower right", frameon=False, ncol=3)
    axis.spines[["top", "right"]].set_visible(False)
    axis.tick_params(colors=MUTED, labelsize=8.5)
    fig.savefig(path, dpi=150, facecolor=BG, bbox_inches="tight", pad_inches=0.18)
    plt.close(fig)


def trend(path: Path, title: str, x_label: str, labels: list, values: list, upper=None) -> None:
    if len(values) < 2:
        return
    fig, axis = plt.subplots(figsize=(10.5, 2.6), layout="constrained", facecolor=BG)
    axis.set_facecolor(BG)
    axis.plot(labels, values, "o-", color="#0f766e", linewidth=2.2)
    axis.set_xlabel("Build", color=MUTED)
    axis.set_ylabel(x_label, color=MUTED)
    axis.set_ylim(bottom=0, top=upper)
    axis.set_title(title, loc="left", fontweight="bold", color=INK)
    axis.spines[["top", "right"]].set_visible(False)
    fig.savefig(path, dpi=150, facecolor=BG)
    plt.close(fig)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--summary", required=True, type=Path)
    parser.add_argument("--history", nargs="*", type=Path, default=[])
    args = parser.parse_args()
    result = json.loads(args.summary.read_text())
    directory = args.summary.parent
    distribution_overview(directory / "distribution.png", result)
    grouped = result.get("grouped", {})
    horizontal(directory / "modules.png", "Module Execution Breakdown (Top Suites Consolidated)", grouped.get("module", {}), limit=12, rest_label="Other Backend & Unit Suites")
    horizontal(directory / "suites.png", "Test Classification & Tags Coverage", grouped.get("tags", {}), limit=12, rest_label="Other Classifications")
    history = [json.loads(path.read_text()) for path in args.history] + [result]
    measured = [(str(item["run_id"]), item["pass_percent"]) for item in history if item.get("pass_percent") is not None]
    trend(directory / "pass-trend.png", "Pass rate trend", "Pass rate (%)",
          [label for label, _ in measured], [value for _, value in measured], 100)
    latency = [(str(item["run_id"]), item["performance"]["p95_ms"]) for item in history
               if item.get("performance", {}).get("p95_ms") is not None]
    trend(directory / "performance-trend.png", "Performance trend", "P95 (ms)",
          [label for label, _ in latency], [value for _, value in latency])


if __name__ == "__main__":
    main()
