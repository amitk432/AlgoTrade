"""Render executive PNGs from sanitized aggregate summaries."""
import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")

import matplotlib.pyplot as plt

COLOURS = {
    "passed": "#127450", "failed": "#a52a3b", "skipped": "#536681",
    "blocked": "#965809", "flaky": "#ba6f09", "not_executed": "#b7c5d4",
}


def horizontal(path, title, groups):
    if not groups:
        return
    labels = list(groups)
    figure, axis = plt.subplots(figsize=(6.6, max(2.2, len(labels) * 0.34 + 1.1)), layout="constrained")
    left = [0] * len(labels)
    for status, colour in COLOURS.items():
        counts = [groups[label].get(status, 0) for label in labels]
        if any(counts):
            axis.barh(labels, counts, left=left, color=colour, label=status.replace("_", " ").title())
            left = [before + count for before, count in zip(left, counts, strict=True)]
    if max(left) == 0:
        plt.close(figure)
        return
    axis.invert_yaxis()
    axis.set_title(title, loc="left", color="#14283c", fontweight="bold")
    axis.set_xlabel("Cases")
    axis.legend(fontsize=8, loc="best")
    axis.spines[["top", "right"]].set_visible(False)
    figure.savefig(path, dpi=135, facecolor="#ffffff")
    plt.close(figure)


def trend(path, title, x_label, labels, values, upper=None):
    if len(values) < 2:
        return
    figure, axis = plt.subplots(figsize=(6.6, 2.5), layout="constrained")
    axis.plot(labels, values, "o-", color="#126f85", linewidth=2)
    axis.set_xlabel("Build")
    axis.set_ylabel(x_label)
    axis.set_ylim(bottom=0, top=upper)
    axis.set_title(title, loc="left", fontweight="bold", color="#14283c")
    axis.spines[["top", "right"]].set_visible(False)
    figure.savefig(path, dpi=135, facecolor="#ffffff")
    plt.close(figure)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--summary", required=True, type=Path)
    parser.add_argument("--history", nargs="*", type=Path, default=[])
    args = parser.parse_args()
    result = json.loads(args.summary.read_text())
    directory = args.summary.parent
    horizontal(directory / "distribution.png", "Test result distribution", {"All reported cases": result["counts"]})
    grouped = result.get("grouped", {})
    horizontal(directory / "modules.png", "Module results", grouped.get("module", {}))
    horizontal(directory / "suites.png", "Suite results", grouped.get("tags", {}))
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
