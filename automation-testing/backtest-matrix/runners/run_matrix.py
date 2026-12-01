"""Resumable SQLite-checkpointed API Runner for the 4,032-Case Backtesting Matrix."""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import os
import sqlite3
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import UTC, datetime
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
MANIFEST_DIR = ROOT / "manifests"
CHECKPOINT_DB = ROOT / "checkpoints" / "campaign_checkpoint.sqlite"
REPORT_DIR = ROOT / "reports"

sys.path.insert(0, str(ROOT / "generators"))
from generate_matrix import generate_catalog, write_outputs  # noqa: E402


def _init_db(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS matrix_runs (
            campaign_id TEXT NOT NULL,
            test_case_id TEXT NOT NULL,
            weekday TEXT NOT NULL,
            entry_time TEXT NOT NULL,
            exit_time TEXT NOT NULL,
            business_validity TEXT NOT NULL,
            status TEXT NOT NULL,
            http_status INTEGER,
            job_id TEXT,
            net_pnl_usd REAL,
            return_pct REAL,
            duration_ms REAL,
            error_detail TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (campaign_id, test_case_id)
        )
        """
    )
    conn.commit()


def _execute_case(case: dict, api_base: str, token: str) -> dict:
    t0 = time.perf_counter()
    payload = json.loads(case["payload_json"])
    headers = {"Authorization": f"Bearer {token}"}
    is_valid = case["business_validity"] == "valid"

    try:
        with httpx.Client(base_url=api_base, timeout=30.0) as client:
            resp = client.post("/api/backtests/btc-atm-straddle/summary", json=payload, headers=headers)
            if not is_valid:
                ok = resp.status_code == 422
                return {
                    "status": "passed" if ok else "failed",
                    "http_status": resp.status_code,
                    "job_id": None,
                    "net_pnl_usd": None,
                    "return_pct": None,
                    "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "error_detail": "" if ok else f"Expected 422 rejection, got {resp.status_code}",
                }

            if resp.status_code not in (200, 202):
                return {
                    "status": "failed",
                    "http_status": resp.status_code,
                    "job_id": None,
                    "net_pnl_usd": None,
                    "return_pct": None,
                    "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "error_detail": resp.text[:300],
                }

            job_id = resp.json().get("job_id")
            if not job_id:
                return {
                    "status": "passed",
                    "http_status": resp.status_code,
                    "job_id": None,
                    "net_pnl_usd": None,
                    "return_pct": None,
                    "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                    "error_detail": "",
                }

            # Poll job completion
            for _ in range(180):
                st = client.get(f"/api/backtests/jobs/{job_id}", headers=headers)
                data = st.json()
                if data.get("status") == "SUCCESS":
                    res = data.get("result") or {}
                    return {
                        "status": "passed",
                        "http_status": 200,
                        "job_id": job_id,
                        "net_pnl_usd": res.get("net_pnl_usd"),
                        "return_pct": res.get("return_pct"),
                        "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                        "error_detail": "",
                    }
                if data.get("status") == "FAILURE":
                    return {
                        "status": "failed",
                        "http_status": 500,
                        "job_id": job_id,
                        "net_pnl_usd": None,
                        "return_pct": None,
                        "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                        "error_detail": str(data.get("error") or "Job failed"),
                    }
                time.sleep(1.0)
            return {
                "status": "interrupted",
                "http_status": 504,
                "job_id": job_id,
                "net_pnl_usd": None,
                "return_pct": None,
                "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
                "error_detail": "Job polling timed out",
            }
    except Exception as exc:  # noqa: BLE001
        return {
            "status": "blocked",
            "http_status": 0,
            "job_id": None,
            "net_pnl_usd": None,
            "return_pct": None,
            "duration_ms": round((time.perf_counter() - t0) * 1000, 1),
            "error_detail": str(exc)[:300],
        }


def _export_reports(conn: sqlite3.Connection, campaign_id: str, cases: list[dict]) -> None:
    REPORT_DIR.mkdir(parents=True, exist_ok=True)
    rows = conn.execute(
        "SELECT test_case_id, weekday, entry_time, exit_time, business_validity, status, http_status, net_pnl_usd, return_pct, duration_ms, error_detail "
        "FROM matrix_runs WHERE campaign_id = ?",
        [campaign_id],
    ).fetchall()
    by_id = {r[0]: r for r in rows}

    with gzip.open(REPORT_DIR / "backtest_results.csv.gz", "wt", encoding="utf-8", newline="") as gz:
        w = csv.writer(gz)
        w.writerow(["test_case_id", "weekday", "entry_time", "exit_time", "validity", "status", "http_status", "net_pnl_usd", "return_pct", "duration_ms", "error_detail"])
        for c in cases:
            r = by_id.get(c["test_case_id"])
            if r:
                w.writerow(r)
            else:
                w.writerow([c["test_case_id"], c["weekday"], c["entry_time"], c["exit_time"], c["business_validity"], "pending", "", "", "", "", ""])

    # Generate 7x(24x24) HTML Heatmap Report
    colors = {"passed": "#22c55e", "failed": "#f87171", "pending": "#64748b", "blocked": "#f59e0b", "interrupted": "#f59e0b"}
    sections = []
    for day in ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]:
        grid_cells = []
        for eh in range(24):
            row_cells = [f"<th>{eh:02d}:00</th>"]
            for xh in range(24):
                cid = f"BT-MATRIX-{day[:3].upper()}-E{eh:02d}00-X{xh:02d}00"
                r = by_id.get(cid)
                st = r[5] if r else "pending"
                col = colors.get(st, "#64748b")
                row_cells.append(f"<td title='{cid}: {st}' style='background:{col};width:14px;height:14px'></td>")
            grid_cells.append("<tr>" + "".join(row_cells) + "</tr>")
        sections.append(f"<h2>{day}</h2><table><tbody>{''.join(grid_cells)}</tbody></table>")

    (REPORT_DIR / "backtest_matrix_report.html").write_text(
        "<!doctype html><html><head><meta charset='utf-8'><title>Matrix Heatmaps</title>"
        "<style>body{font-family:system-ui;background:#080d16;color:#f1f5f9;padding:24px}table{border-collapse:collapse;margin-bottom:24px}td,th{border:1px solid #1e293b;font-size:10px;padding:1px 3px}</style></head>"
        f"<body><h1>Campaign {campaign_id} — 7x(24x24) Correctness Heatmaps</h1>{''.join(sections)}</body></html>"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["preview", "full_matrix", "weekday", "individual_case", "resume", "failed_only"], required=True)
    parser.add_argument("--day", default="Monday")
    parser.add_argument("--case-id", default="")
    parser.add_argument("--campaign-id", default="latest")
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--shard-index", type=int, default=0)
    parser.add_argument("--total-shards", type=int, default=1)
    args = parser.parse_args()

    cases, manifest = generate_catalog()
    write_outputs(cases, manifest)
    campaign_id = manifest["campaign_id"] if args.campaign_id == "latest" else args.campaign_id

    if args.mode == "preview":
        print(json.dumps(manifest, indent=2))
        return

    CHECKPOINT_DB.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(CHECKPOINT_DB)
    _init_db(conn)

    selected = cases
    if args.mode == "weekday":
        selected = [c for c in cases if c["weekday"].lower() == args.day.lower()]
    elif args.mode == "individual_case":
        selected = [c for c in cases if c["test_case_id"] == args.case_id]
    elif args.mode in ("resume", "failed_only"):
        done_ids = {
            r[0]
            for r in conn.execute(
                "SELECT test_case_id FROM matrix_runs WHERE campaign_id = ? AND status = 'passed'",
                [campaign_id],
            ).fetchall()
        }
        if args.mode == "resume":
            selected = [c for c in cases if c["test_case_id"] not in done_ids]
        else:
            failed_ids = {
                r[0]
                for r in conn.execute(
                    "SELECT test_case_id FROM matrix_runs WHERE campaign_id = ? AND status IN ('failed', 'interrupted', 'blocked')",
                    [campaign_id],
                ).fetchall()
            }
            selected = [c for c in cases if c["test_case_id"] in failed_ids]

    if args.total_shards > 1:
        selected = [c for idx, c in enumerate(selected) if idx % args.total_shards == args.shard_index]

    api_base = os.getenv("API_BASE_URL", "http://127.0.0.1:8000")
    token = os.getenv("TEST_OPERATOR_TOKEN", "test-operator-token")

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = {pool.submit(_execute_case, c, api_base, token): c for c in selected}
        for fut in as_completed(futs):
            c = futs[fut]
            res = fut.result()
            conn.execute(
                """
                INSERT OR REPLACE INTO matrix_runs
                (campaign_id, test_case_id, weekday, entry_time, exit_time, business_validity, status, http_status, job_id, net_pnl_usd, return_pct, duration_ms, error_detail, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    campaign_id,
                    c["test_case_id"],
                    c["weekday"],
                    c["entry_time"],
                    c["exit_time"],
                    c["business_validity"],
                    res["status"],
                    res["http_status"],
                    res["job_id"],
                    res["net_pnl_usd"],
                    res["return_pct"],
                    res["duration_ms"],
                    res["error_detail"],
                    datetime.now(UTC).isoformat(),
                ],
            )
            conn.commit()

    _export_reports(conn, campaign_id, cases)
    conn.close()
    print(f"Executed {len(selected)} matrix cases for campaign {campaign_id}. Reports saved to {REPORT_DIR}")


if __name__ == "__main__":
    main()
