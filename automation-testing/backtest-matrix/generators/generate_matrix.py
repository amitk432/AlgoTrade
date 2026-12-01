"""Generator for the 4,032-case Hourly Entry/Exit x Individual Weekday Backtest Matrix."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
from datetime import time
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = ROOT / "config" / "hourly-weekday-matrix.yaml"
MANIFEST_DIR = ROOT / "manifests"

WEEKDAY_MAP = {
    "Monday": (0, "MON"),
    "Tuesday": (1, "TUE"),
    "Wednesday": (2, "WED"),
    "Thursday": (3, "THU"),
    "Friday": (4, "FRI"),
    "Saturday": (5, "SAT"),
    "Sunday": (6, "SUN"),
}
EXPIRY = time(17, 30)


def classify_case(entry_h: int, exit_h: int) -> tuple[str, bool, str]:
    entry_t = time(entry_h, 0)
    exit_t = time(exit_h, 0)

    if entry_h < exit_h:
        chrono = "same_day"
    elif entry_h == exit_h:
        chrono = "equal_time"
    else:
        chrono = "reverse_time"

    if entry_t < EXPIRY:
        valid = exit_t > entry_t and exit_t <= EXPIRY
        if not valid:
            reason = (
                "Rejected by StraddleHours.validate_hours: when entry < 17:30 IST, "
                "exit must be strictly after entry and <= 17:30 IST expiry."
            )
        else:
            reason = "Valid same-day pre-expiry window."
    else:
        valid = exit_t > entry_t or exit_t <= EXPIRY
        if not valid:
            reason = (
                "Rejected by StraddleHours.validate_hours: when entry >= 17:30 IST, "
                "exit cannot equal entry or fall between 17:31 and entry."
            )
        else:
            reason = "Valid post-17:30 evening or overnight-before-expiry window."

    return chrono, valid, reason


def generate_catalog() -> tuple[list[dict], dict]:
    cfg = yaml.safe_load(CONFIG_PATH.read_text())
    cfg_hash = hashlib.sha256(CONFIG_PATH.read_bytes()).hexdigest()[:12]
    campaign_id = f"{cfg['campaign']['name']}-v{cfg['campaign']['version']}-{cfg_hash}"
    fixed = cfg["fixed_parameters"]
    start_date = cfg["date_range"]["start_date"]
    end_date = cfg["date_range"]["end_date"]

    cases: list[dict] = []
    counts = {
        "total_raw": 0,
        "valid": 0,
        "negative": 0,
        "same_day": 0,
        "equal_time": 0,
        "reverse_time": 0,
        "by_day": {},
    }

    for day_name in cfg["matrix"]["weekdays"]["values"]:
        day_num, day_code = WEEKDAY_MAP[day_name]
        day_stats = {"raw": 0, "valid": 0, "negative": 0}
        for entry_h in range(24):
            for exit_h in range(24):
                e_str = f"{entry_h:02d}:00"
                x_str = f"{exit_h:02d}:00"
                case_id = f"BT-MATRIX-{day_code}-E{entry_h:02d}00-X{exit_h:02d}00"
                chrono, valid, reason = classify_case(entry_h, exit_h)

                payload = {
                    "start_date": start_date,
                    "end_date": end_date,
                    "entry_time": e_str,
                    "exit_time": x_str,
                    "weekdays": [day_num],
                    "lot_size": fixed["lot_size"],
                    "max_exit_usd": fixed["max_exit_usd"],
                    "stop_loss": fixed["stop_loss"],
                    "take_profit": fixed["take_profit"],
                    "fee_bps": fixed["fee_bps"],
                    "slippage_points": fixed["slippage_points"],
                    "rebalance_on_imbalance": fixed["rebalance_on_imbalance"],
                }

                cases.append({
                    "test_case_id": case_id,
                    "title": f"{day_name} Entry {e_str} IST -> Exit {x_str} IST",
                    "requirement_id": "REQ-BT-01",
                    "weekday": day_name,
                    "weekday_num": day_num,
                    "entry_time": e_str,
                    "exit_time": x_str,
                    "timezone": cfg["timezone"],
                    "start_date": start_date,
                    "end_date": end_date,
                    "chronological_class": chrono,
                    "business_validity": "valid" if valid else "invalid",
                    "expected_outcome": "HTTP 202 / Completed" if valid else "HTTP 422 Validation Error",
                    "classification_reason": reason,
                    "priority": "P1" if valid else "P2",
                    "tags": f"backtest_matrix,backtest_{day_name.lower()},{'positive' if valid else 'negative'}",
                    "campaign_id": campaign_id,
                    "payload_json": json.dumps(payload),
                })

                counts["total_raw"] += 1
                counts[chrono] += 1
                day_stats["raw"] += 1
                if valid:
                    counts["valid"] += 1
                    day_stats["valid"] += 1
                else:
                    counts["negative"] += 1
                    day_stats["negative"] += 1

        counts["by_day"][day_name] = day_stats

    manifest = {
        "campaign_id": campaign_id,
        "config_hash": cfg_hash,
        "date_range": {"start_date": start_date, "end_date": end_date},
        "fixed_parameters": fixed,
        "counts": counts,
    }
    return cases, manifest


def write_outputs(cases: list[dict], manifest: dict) -> None:
    MANIFEST_DIR.mkdir(parents=True, exist_ok=True)
    (MANIFEST_DIR / "backtest_test_cases.json").write_text(json.dumps(cases, indent=2))
    (MANIFEST_DIR / "backtest_matrix_manifest.json").write_text(json.dumps(manifest, indent=2))

    csv_path = MANIFEST_DIR / "backtest_test_cases.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(cases[0].keys()))
        writer.writeheader()
        writer.writerows(cases)

    c = manifest["counts"]
    rows_html = "\n".join(
        f"<tr><td>{d}</td><td>{s['raw']}</td><td>{s['valid']}</td><td>{s['negative']}</td></tr>"
        for d, s in c["by_day"].items()
    )
    html = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>Backtest Matrix Summary</title>
<style>body{{font-family:system-ui;background:#080d16;color:#f1f5f9;padding:24px}}
table{{border-collapse:collapse;width:100%;max-width:720px}}th,td{{border:1px solid #263548;padding:8px 12px;text-align:right}}
th:first-child,td:first-child{{text-align:left}}</style></head>
<body><h1>Delta Research — 4,032-Case Backtest Matrix Summary</h1>
<p>Campaign: <strong>{manifest['campaign_id']}</strong> | Range: {manifest['date_range']['start_date']} to {manifest['date_range']['end_date']}</p>
<p>Raw: <strong>{c['total_raw']}</strong> | Valid: <strong>{c['valid']}</strong> | Negative: <strong>{c['negative']}</strong> (Same-day: {c['same_day']}, Equal: {c['equal_time']}, Reverse: {c['reverse_time']})</p>
<table><thead><tr><th>Weekday</th><th>Raw</th><th>Valid</th><th>Negative</th></tr></thead>
<tbody>{rows_html}</tbody></table></body></html>"""
    (MANIFEST_DIR / "backtest_matrix_summary.html").write_text(html)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview-only", action="store_true")
    args = parser.parse_args()
    cases, manifest = generate_catalog()
    if not args.preview_only:
        write_outputs(cases, manifest)
    print(json.dumps(manifest["counts"], indent=2))


if __name__ == "__main__":
    main()
