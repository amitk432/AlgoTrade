"""Integrity audit of a pinned snapshot: invariants, tick alignment, per-day coverage and gap classification.

Coverage is reported per series and per UTC day as observed/expected minutes. A missing *trade* minute is not
proof of missing data: a perpetual can simply have no trades in a minute. When the MARK series has that minute
the gap is classified `no_trades` (the venue was up, nothing traded); when both are missing it is `unknown`.
"""

from __future__ import annotations

import math
from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from itertools import pairwise

from app.gold.data import read_series


def _day(t: int) -> str:
    return datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%d")


def _runs(missing: list[int]) -> list[tuple[int, int]]:
    """Collapse sorted missing minute timestamps into [start, end] runs."""
    out: list[tuple[int, int]] = []
    for t in missing:
        if out and t == out[-1][1] + 60:
            out[-1] = (out[-1][0], t)
        else:
            out.append((t, t))
    return out


def audit_series(rows: list[tuple], *, tick: Decimal | None, has_volume: bool, positive: bool = True) -> dict:
    invalid = defaultdict(int)
    examples: list[str] = []
    for t, o, h, lo, c, v in rows:
        problems = []
        vals = (o, h, lo, c)
        if any(x is None or math.isnan(x) for x in vals):
            problems.append("non_finite")
        else:
            if positive and min(vals) <= 0:
                problems.append("non_positive_price")
            if not (lo <= min(o, c) and max(o, c) <= h):
                problems.append("ohlc_invariant")
            if tick:
                for x in vals:
                    if (Decimal(str(x)) / tick) % 1 != 0:
                        problems.append("off_tick")
                        break
        if has_volume and (v is None or v < 0):
            problems.append("bad_volume")
        for p in problems:
            invalid[p] += 1
            if len(examples) < 10:
                examples.append(f"{datetime.fromtimestamp(t, UTC).isoformat()} {p} {vals} vol={v}")
    times = [r[0] for r in rows]
    unsorted = sum(1 for a, b in pairwise(times) if b <= a)
    return {"rows": len(rows), "invalid": dict(invalid), "invalid_examples": examples, "unsorted_or_dup": unsorted}


def audit_snapshot(snap: dict, tick: Decimal | None, listing_s: int, through_s: int) -> dict:
    """Full report for a snapshot: per-kind invariants and per-day coverage with classified gaps."""
    series = {k: read_series(snap, k) for k in snap["files"]}
    report: dict = {"snapshot": snap["id"], "symbol": snap["symbol"], "kinds": {}}
    for kind, rows in series.items():
        r = audit_series(rows, tick=tick if kind == "trade" else None, has_volume=kind == "trade",
                         positive=kind != "funding")
        if rows:
            r["first"] = datetime.fromtimestamp(rows[0][0], UTC).isoformat()
            r["last"] = datetime.fromtimestamp(rows[-1][0], UTC).isoformat()
        report["kinds"][kind] = r

    trade_t = {r[0] for r in series.get("trade", [])}
    mark_t = {r[0] for r in series.get("mark", [])}
    start = listing_s - listing_s % 60
    days: dict[str, dict] = defaultdict(lambda: {"expected": 0, "trade": 0, "mark": 0, "no_trades": 0, "unknown": 0})
    unknown_missing: list[int] = []
    for t in range(start, through_s + 1, 60):
        d = days[_day(t)]
        d["expected"] += 1
        in_trade, in_mark = t in trade_t, t in mark_t
        d["trade"] += in_trade
        d["mark"] += in_mark
        if not in_trade:
            if in_mark:
                d["no_trades"] += 1
            else:
                d["unknown"] += 1
                unknown_missing.append(t)
    for d in days.values():
        exp = d["expected"]
        d["mark_coverage"] = round(d["mark"] / exp, 4) if exp else None
        d["trade_minutes_pct"] = round(d["trade"] / exp, 4) if exp else None
        # verified = every minute is either a trade candle or provably-up (mark present) with no trade
        d["status"] = "verified" if d["unknown"] == 0 else ("partial" if d["unknown"] < exp else "unknown")
    report["days"] = dict(sorted(days.items()))
    report["unknown_gaps"] = [
        {"from": datetime.fromtimestamp(a, UTC).isoformat(), "to": datetime.fromtimestamp(b, UTC).isoformat(),
         "minutes": (b - a) // 60 + 1}
        for a, b in _runs(unknown_missing)
    ][:500]
    report["summary"] = {
        "days": len(days),
        "verified_days": sum(1 for d in days.values() if d["status"] == "verified"),
        "partial_days": sum(1 for d in days.values() if d["status"] == "partial"),
        "unknown_days": sum(1 for d in days.values() if d["status"] == "unknown"),
        "expected_minutes": sum(d["expected"] for d in days.values()),
        "trade_minutes": len(trade_t),
        "unknown_minutes": len(unknown_missing),
    }
    return report
