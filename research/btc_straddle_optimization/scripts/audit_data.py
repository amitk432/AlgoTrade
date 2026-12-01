"""Phase 0: Read-only audit of all local DuckDB historical archives & PC hardware."""
from __future__ import annotations

import json
import os
import platform
import sys
from datetime import UTC, datetime
from pathlib import Path

import duckdb
import psutil

ROOT = Path(__file__).resolve().parents[3]
OPTIONS_DIR = ROOT / "options-data"
OUT_PATH = Path(__file__).resolve().parents[1] / "results" / "data_audit_report.json"


def _audit_db(path: Path, queries: dict[str, str]) -> dict:
    if not path.is_file():
        return {"present": False, "file": str(path)}
    info = {
        "present": True,
        "file": str(path.relative_to(ROOT)),
        "size_mb": round(path.stat().st_size / (1024 * 1024), 2),
    }
    con = duckdb.connect(str(path), read_only=True, config={"threads": 2})
    try:
        tables = [r[0] for r in con.execute("SHOW TABLES").fetchall()]
        info["tables"] = tables
        for key, sql in queries.items():
            try:
                res = con.execute(sql).fetchone()
                info[key] = [str(x) if x is not None else None for x in res] if len(res) > 1 else (str(res[0]) if res[0] is not None else None)
            except Exception as exc:
                info[key] = f"error: {exc}"
    finally:
        con.close()
    return info


def main() -> None:
    vm = psutil.virtual_memory()
    disk = psutil.disk_usage(str(ROOT))
    hardware = {
        "os": platform.platform(),
        "python": sys.version.split()[0],
        "physical_cores": psutil.cpu_count(logical=False),
        "logical_cores": psutil.cpu_count(logical=True),
        "total_ram_gb": round(vm.total / (1024**3), 2),
        "available_ram_gb": round(vm.available / (1024**3), 2),
        "free_disk_gb": round(disk.free / (1024**3), 2),
    }

    trades = _audit_db(
        OPTIONS_DIR / "trades.duckdb",
        {
            "total_ticks": "SELECT COUNT(*) FROM ticks",
            "span_utc": "SELECT MIN(traded_at), MAX(traded_at) FROM ticks",
            "distinct_expiries": "SELECT COUNT(DISTINCT expiry), MIN(expiry), MAX(expiry) FROM ticks",
            "distinct_contracts": "SELECT COUNT(DISTINCT symbol) FROM ticks",
            "nonpositive_prices": "SELECT COUNT(*) FROM ticks WHERE price <= 0 OR price IS NULL",
        },
    )
    candles = _audit_db(
        OPTIONS_DIR / "delta_candles_1m.duckdb",
        {
            "option_bars": "SELECT COUNT(*), MIN(time_utc), MAX(time_utc) FROM candles_1m",
            "index_bars": "SELECT COUNT(*), MIN(time_utc), MAX(time_utc) FROM index_1m",
            "distinct_expiries": "SELECT COUNT(DISTINCT expiry), MIN(expiry), MAX(expiry) FROM candles_1m",
            "nonpositive_option_bars": "SELECT COUNT(*) FROM candles_1m WHERE close <= 0 OR close IS NULL",
        },
    )
    deribit_raw = _audit_db(
        OPTIONS_DIR / "deribit.duckdb",
        {
            "total_ticks": "SELECT COUNT(*), MIN(traded_at), MAX(traded_at) FROM ticks",
            "distinct_expiries": "SELECT COUNT(DISTINCT expiry), MIN(expiry), MAX(expiry) FROM ticks",
            "daily_usd_start_check": (
                "SELECT MIN(expiry), COUNT(DISTINCT expiry) FROM ticks "
                "WHERE expiry >= DATE '2020-02-04'"
            ),
        },
    )
    deribit_usd = _audit_db(
        OPTIONS_DIR / "deribit_daily_usd.duckdb",
        {
            "total_ticks": "SELECT COUNT(*), MIN(traded_at), MAX(traded_at) FROM ticks",
            "distinct_expiries": "SELECT COUNT(DISTINCT expiry), MIN(expiry), MAX(expiry) FROM ticks",
            "index_bars": "SELECT COUNT(*), MIN(time_utc), MAX(time_utc) FROM index_1m",
            "nonpositive_prices": "SELECT COUNT(*) FROM ticks WHERE price <= 0 OR price IS NULL",
        },
    )

    completeness_path = OPTIONS_DIR / "completeness_report.json"
    completeness_summary = {}
    if completeness_path.is_file():
        comp = json.loads(completeness_path.read_text())
        completeness_summary = {
            "generated_at_utc": comp.get("generated_at_utc"),
            "total_real_option_ticks": comp.get("total_real_option_ticks"),
            "total_1m_bars": comp.get("total_1m_bars"),
            "delta_full_missing_days_count": comp.get("delta_ticks", {}).get("full_missing_days_count"),
            "delta_partial_days_count": comp.get("delta_ticks", {}).get("partial_days_count"),
        }

    report = {
        "audited_at_utc": datetime.now(UTC).isoformat(),
        "hardware": hardware,
        "archives": {
            "delta_trades": trades,
            "delta_candles_1m": candles,
            "deribit_raw": deribit_raw,
            "deribit_daily_usd": deribit_usd,
        },
        "completeness_report_summary": completeness_summary,
        "start_date_rationale": (
            "deribit.duckdb begins 2016-11-29 with weekly/monthly expiries only; "
            "deribit_daily_usd.duckdb (daily 0DTE/1DTE USD-converted straddle ticks + index_1m) "
            "begins 2020-02-04 when daily BTC options became consistently listed."
        ),
        "frozen_period": {"start_date": "2020-02-04", "end_date": "2026-11-28"},
    }
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
