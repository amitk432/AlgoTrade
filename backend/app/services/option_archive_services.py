import csv
import gzip
import sqlite3
from contextlib import closing
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path

ROOT = Path("btc-options-1m")


def same_day_pairs(day, entry, exit_at, *, root=None):
    index = (ROOT if root is None else root) / "coverage.sqlite"
    if not index.exists():
        return {}

    expiry = day.strftime("%d%m%y")
    first = datetime.fromtimestamp(entry, UTC).date().isoformat()
    last = datetime.fromtimestamp(exit_at - 1, UTC).date().isoformat()
    by_side = {"C": {}, "P": {}}
    at_entry = {"C": set(), "P": set()}
    with closing(sqlite3.connect(f"file:{index}?mode=ro", uri=True)) as db:
        for symbol, name, start in db.execute(
            """select symbol, file, start from windows
               where day between ? and ? and stop > ? and start < ? and rows > 0
                 and (symbol glob ? or symbol glob ?)
               order by start""",
            (first, last, entry, exit_at, f"C-BTC-*-{expiry}", f"P-BTC-*-{expiry}"),
        ):
            side, _, strike, _ = symbol.split("-")
            strike = Decimal(strike)
            by_side[side].setdefault(strike, []).append(name)
            if start <= entry:
                at_entry[side].add(strike)
    calls, puts = by_side["C"], by_side["P"]
    return {
        strike: (calls[strike], puts[strike])
        for strike in at_entry["C"] & at_entry["P"]
    }


def option_marks(names, start, end, *, root=None):
    root = ROOT if root is None else root
    marks = {}
    for name in names:
        with gzip.open(root / name, "rt", newline="") as source:
            for row in csv.DictReader(source):
                stamp = int(datetime.fromisoformat(row["timestamp_utc"]).timestamp())
                if start <= stamp < end:
                    opening = Decimal(row["open"])
                    closing_price = Decimal(row["close"])
                    if all(
                        price.is_finite() and price >= 0
                        for price in (opening, closing_price)
                    ):
                        marks[stamp] = opening, closing_price
    return marks


def page(
    year: int | None,
    day: str | None,
    offset: int,
    expiry: str | None = None,
    option_type: str | None = None,
):
    index = ROOT / "coverage.sqlite"
    if not index.exists():
        return {"rows": [], "next_offset": None}
    conditions = ["rows > 0"]
    params = []
    if year:
        conditions.append("day between ? and ?")
        params.extend([f"{year}-01-01", f"{year}-12-31"])
    if day:
        conditions.append("day = ?")
        params.append(day)
    # Delta option symbols end in DDMMYY. SQLite date functions expect ISO dates.
    expiry_date = "('20' || substr(symbol,-2) || '-' || substr(symbol,-4,2) || '-' || substr(symbol,-6,2))"
    if option_type:
        conditions.append("symbol glob ?")
        params.append(option_type[0] + "-BTC-*")
    if expiry in ("weekly", "monthly"):
        conditions.append(f"strftime('%w',{expiry_date}) = '5'")
        if expiry == "monthly":
            conditions.append(
                f"strftime('%m',{expiry_date},'+7 days') != strftime('%m',{expiry_date})"
            )
    elif expiry is not None:
        conditions.append(f"{expiry_date} = date(day, ?)")
        params.append(f"+{int(expiry)} days")
    query = (
        "select file, rows from windows where "
        + " and ".join(conditions)
        + " order by day desc,symbol"
    )
    rows = []
    skip = offset
    with closing(sqlite3.connect(f"file:{index}?mode=ro", uri=True)) as db:
        for name, count in db.execute(query, params):
            if skip >= count:
                skip -= count
                continue
            with gzip.open(ROOT / name, "rt", newline="") as source:
                for i, row in enumerate(csv.DictReader(source)):
                    if i >= skip:
                        symbol = row["symbol"]
                        code = symbol[-6:]
                        row["expiry_ist"] = f"20{code[4:]}-{code[2:4]}-{code[:2]} 17:30"
                        row["option_type"] = "CE" if symbol.startswith("C-") else "PE"
                        rows.append(row)
                    if len(rows) > 100:
                        return {"rows": rows[:100], "next_offset": offset + 100}
            skip = 0
    return {"rows": rows, "next_offset": None}
