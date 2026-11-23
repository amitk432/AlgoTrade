"""Resume a UTC three-year BTC option export into daily contract CSV partitions."""

import asyncio
import csv
import gzip
import json
import os
import shutil
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import httpx

ROOT = Path(os.environ.get("ARCHIVE_DIR", "btc-options-1m"))
ROOT.mkdir(parents=True, exist_ok=True)
db = sqlite3.connect(ROOT / "coverage.sqlite")
db.execute("pragma journal_mode=wal")
db.execute(
    "create table if not exists windows(symbol text, day text, start int, stop int, rows int, file text, primary key(symbol,start,stop))"
)
db.execute("create index if not exists by_day on windows(day,symbol)")
cfg = ROOT / "window.json"
if not cfg.exists():
    end = datetime.now(UTC).replace(second=0, microsecond=0)
    cfg.write_text(
        json.dumps(
            {
                "start": end.replace(year=end.year - 3).isoformat(),
                "end_exclusive": end.isoformat(),
            }
        )
    )


def stamp(value):
    return int(datetime.fromisoformat(value).timestamp())


window = json.loads(cfg.read_text())
START, END = stamp(window["start"]), stamp(window["end_exclusive"])
FIELDS = ["timestamp_utc", "symbol", "open", "high", "low", "close"]


async def fetch(client, path, params):
    for attempt in range(8):
        try:
            response = await client.get(path, params=params)
            response.raise_for_status()
            payload = response.json()
            if not payload["success"]:
                raise ValueError(str(payload))
            return payload
        except (httpx.HTTPError, ValueError):
            if attempt == 7:
                raise
            await asyncio.sleep(min(60, 2**attempt))


async def export(client, product):
    symbol = product["symbol"]
    start = max(START, stamp(product["launch_time"]) // 60 * 60)
    end = min(END, stamp(product["settlement_time"]) + 60)
    while start < end:
        stop = min(end, (start // 86400 + 1) * 86400)
        day = datetime.fromtimestamp(start, UTC).date().isoformat()
        if not db.execute(
            "select 1 from windows where symbol=? and start=? and stop=?",
            (symbol, start, stop),
        ).fetchone():
            if shutil.disk_usage(ROOT).free < 2 * 1024**3:
                raise OSError("Less than 2 GiB disk free; resume after freeing space")
            result = await fetch(
                client,
                "history/candles",
                dict(
                    symbol="MARK:" + symbol, resolution="1m", start=start, end=stop - 1
                ),
            )
            bars = {
                int(b["time"]): b
                for b in result["result"]
                if start <= int(b["time"]) < stop
            }
            relative = Path(day[:4]) / day / (symbol + ".csv.gz")
            if bars:
                file = ROOT / relative
                file.parent.mkdir(parents=True, exist_ok=True)
                tmp = file.with_suffix(".part")
                with gzip.open(tmp, "wt", newline="") as output:
                    writer = csv.writer(output)
                    writer.writerow(FIELDS)
                    for t, b in sorted(bars.items()):
                        writer.writerow(
                            [
                                datetime.fromtimestamp(t, UTC).isoformat(),
                                symbol,
                                *[b[k] for k in FIELDS[2:]],
                            ]
                        )
                tmp.replace(file)
            with db:
                db.execute(
                    "insert into windows values(?,?,?,?,?,?)",
                    (
                        symbol,
                        day,
                        start,
                        stop,
                        len(bars),
                        str(relative) if bars else None,
                    ),
                )
        start = stop


async def main():
    async with httpx.AsyncClient(
        base_url="https://api.india.delta.exchange/v2/", timeout=35
    ) as client:
        for state in ("live", "expired"):
            cursor = None
            while True:
                params = dict(
                    states=state,
                    contract_types="call_options,put_options",
                    underlying_asset_symbols="BTC",
                    page_size=100,
                )
                if cursor:
                    params["after"] = cursor
                page = await fetch(client, "products", params)
                products = [
                    p
                    for p in page["result"]
                    if p["symbol"].startswith(("C-BTC-", "P-BTC-"))
                    and p["launch_time"]
                    and p["settlement_time"]
                    and stamp(p["settlement_time"]) >= START
                ]
                # Interleave contracts so the first data is available during a long backfill.
                for i in range(0, len(products), 5):
                    await asyncio.gather(
                        *(export(client, p) for p in products[i : i + 5])
                    )
                print(
                    state,
                    len(products),
                    db.execute("select sum(rows) from windows").fetchone()[0],
                    flush=True,
                )
                following = page["meta"].get("after")
                if not following or not page["result"]:
                    break
                if following == cursor:
                    raise RuntimeError("Delta repeated the pagination cursor")
                cursor = following
    print("Finished catalogue traversal", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
