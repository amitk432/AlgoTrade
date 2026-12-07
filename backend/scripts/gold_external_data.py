"""External Gold historical data ingestion (Dukascopy XAUUSD, Bitfinex XAUT/USD, MT5 XM Broker, Binance S3).

Normalizes all sources into ZSTD-compressed monthly Parquet partitions + DuckDB-compatible
manifests and snapshots under `settings.gold_data_dir`:

  candles/trade/XAUUSD/<YYYY-MM>-<sha8>.parquet         1m OHLCV bars (Dukascopy / MT5)
  candles/index/XAUT_BITFINEX/<YYYY-MM>-<sha8>.parquet  1m OHLCV bars (Bitfinex tXAUT:USD)
  ticks/XAUUSD/<YYYY-MM>-<sha8>.parquet                 millisecond Bid/Ask ticks (Dukascopy / MT5)

Usage:
  python -m scripts.gold_external_data dukascopy --from 2023-01-01 --to 2026-12-06 --timeframe m1
  python -m scripts.gold_external_data dukascopy --from 2026-11-01 --to 2026-12-06 --timeframe tick
  python -m scripts.gold_external_data bitfinex  --from 2024-01-01 --to 2026-12-06
  python -m scripts.gold_external_data mt5       --symbol XAUUSD --from 2024-01-01 --to 2026-12-06 --timeframe tick
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import UTC, date, datetime
from pathlib import Path

import duckdb
import httpx

from app.gold import data


def _file_sha8(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:8]


def _write_parquet_from_sql(con: duckdb.DuckDBPyConnection, query: str, dest_dir: Path, month: str) -> tuple[str, int]:
    dest_dir.mkdir(parents=True, exist_ok=True)
    tmp = dest_dir / f".{month}.tmp.parquet"
    con.execute(f"COPY ({query}) TO '{tmp}' (FORMAT PARQUET, COMPRESSION ZSTD)")
    count = con.execute(f"SELECT COUNT(*) FROM read_parquet('{tmp}')").fetchone()[0]
    if count == 0:
        tmp.unlink(missing_ok=True)
        return "", 0
    sha8 = _file_sha8(tmp)
    final = dest_dir / f"{month}-{sha8}.parquet"
    for old in dest_dir.glob(f"{month}-*.parquet"):
        if old != final:
            old.unlink(missing_ok=True)
    tmp.replace(final)
    return final.name, int(count)


def _update_manifest(kind: str, symbol: str, partitions: dict[str, str], windows: list[list[int]]) -> None:
    m = data.Manifest.load(kind, symbol)
    m.partitions.update(partitions)
    for w in windows:
        if w not in m.windows:
            m.windows.append(w)
    m.windows.sort()
    m.save()


def _create_xauusd_snapshot() -> dict:
    """Create a pinned snapshot for XAUUSD matching app/gold/data.py format."""
    m = data.Manifest.load("trade", "XAUUSD")
    files = {"trade": [f"candles/trade/XAUUSD/{fn}" for fn in sorted(m.partitions.values())]}
    payload = {"symbol": "XAUUSD", "spot_index": "XAUUSD", "schema_version": 1, "files": files}
    snap_id = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:16]
    snap = {"id": snap_id, "created_at": datetime.now(UTC).isoformat(), **payload}
    data._atomic_write(data.root() / "snapshots" / f"{snap_id}.json", json.dumps(snap, indent=1).encode())
    return snap


# ---------------------------------------------------------------------------
# 1. Dukascopy Bank (via npx dukascopy-node) — XAUUSD m1 or tick
# ---------------------------------------------------------------------------

def ingest_dukascopy(start_date: str, end_date: str, timeframe: str = "m1") -> dict:
    """Download XAUUSD from Dukascopy via `npx dukascopy-node`, filter weekend gaps, store ZSTD Parquet."""
    s_dt = date.fromisoformat(start_date)
    e_dt = date.fromisoformat(end_date)
    if e_dt <= s_dt:
        raise ValueError("end_date must be after start_date")

    # Chunk by month so downloads are resumable and memory-bounded
    chunks: list[tuple[date, date]] = []
    cur = s_dt
    while cur < e_dt:
        if cur.month == 12:
            nxt_month = date(cur.year + 1, 1, 1)
        else:
            nxt_month = date(cur.year, cur.month + 1, 1)
        nxt = min(e_dt, nxt_month)
        chunks.append((cur, nxt))
        cur = nxt

    partitions: dict[str, str] = {}
    windows: list[list[int]] = []
    total_rows = 0

    with tempfile.TemporaryDirectory(prefix="duka_xauusd_") as tmpdir:
        tmp_path = Path(tmpdir)
        for c_start, c_end in chunks:
            month_key = c_start.strftime("%Y-%m")
            cmd = [
                "npx",
                "--yes",
                "dukascopy-node",
                "-i",
                "xauusd",
                "-from",
                c_start.isoformat(),
                "-to",
                c_end.isoformat(),
                "-t",
                timeframe,
                "-v",
                "-f",
                "csv",
                "-dir",
                str(tmp_path),
            ]
            proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
            if proc.returncode != 0:
                print(f"[dukascopy] {month_key} failed: {proc.stderr.strip()}", file=sys.stderr)
                continue
            csv_files = sorted(tmp_path.glob(f"xauusd-{timeframe}-*.csv"))
            if not csv_files:
                continue
            csv_file = csv_files[-1]

            con = duckdb.connect()
            try:
                if timeframe == "tick":
                    dest_dir = data.root() / "ticks" / "XAUUSD"
                    # Filter invalid quotes & weekend closed hours (Sat all day; Sun before 22:00 UTC; Fri >= 22:00 UTC)
                    query = f"""
                        SELECT
                            CAST(timestamp AS BIGINT) AS ts_ms,
                            CAST(askPrice AS DOUBLE) AS ask_price,
                            CAST(bidPrice AS DOUBLE) AS bid_price,
                            CAST(askVolume AS DOUBLE) AS ask_volume,
                            CAST(bidVolume AS DOUBLE) AS bid_volume
                        FROM read_csv_auto('{csv_file}', header=true)
                        WHERE askPrice > 0 AND bidPrice > 0 AND askPrice >= bidPrice
                          AND NOT (
                            dayofweek(to_timestamp(timestamp / 1000.0)) = 6
                            OR (dayofweek(to_timestamp(timestamp / 1000.0)) = 5 AND hour(to_timestamp(timestamp / 1000.0)) >= 22)
                            OR (dayofweek(to_timestamp(timestamp / 1000.0)) = 0 AND hour(to_timestamp(timestamp / 1000.0)) < 22)
                          )
                        ORDER BY ts_ms ASC
                    """
                else:
                    dest_dir = data.root() / "candles" / "trade" / "XAUUSD"
                    query = f"""
                        SELECT
                            CAST(timestamp / 1000 AS BIGINT) AS time_s,
                            CAST(open AS DOUBLE) AS open,
                            CAST(high AS DOUBLE) AS high,
                            CAST(low AS DOUBLE) AS low,
                            CAST(close AS DOUBLE) AS close,
                            CAST(COALESCE(volume, 0.0) AS DOUBLE) AS volume,
                            CAST(timestamp / 1000 + 60 AS BIGINT) AS available_s
                        FROM read_csv_auto('{csv_file}', header=true)
                        WHERE open > 0 AND high >= low AND close > 0
                          AND NOT (
                            dayofweek(to_timestamp(timestamp / 1000.0)) = 6
                            OR (dayofweek(to_timestamp(timestamp / 1000.0)) = 5 AND hour(to_timestamp(timestamp / 1000.0)) >= 22)
                            OR (dayofweek(to_timestamp(timestamp / 1000.0)) = 0 AND hour(to_timestamp(timestamp / 1000.0)) < 22)
                          )
                        ORDER BY time_s ASC
                    """
                fname, cnt = _write_parquet_from_sql(con, query, dest_dir, month_key)
                if fname:
                    partitions[month_key] = fname
                    total_rows += cnt
                    w_start = int(datetime.combine(c_start, datetime.min.time(), UTC).timestamp())
                    w_end = int(datetime.combine(c_end, datetime.min.time(), UTC).timestamp())
                    windows.append([w_start, w_end])
                    print(f"[dukascopy:{timeframe}] {month_key} -> {fname} ({cnt:,} rows)", flush=True)
            finally:
                con.close()
                csv_file.unlink(missing_ok=True)

    if timeframe != "tick" and partitions:
        _update_manifest("trade", "XAUUSD", partitions, windows)
        snap = _create_xauusd_snapshot()
        return {"source": "dukascopy", "timeframe": timeframe, "rows": total_rows, "partitions": len(partitions), "snapshot_id": snap["id"]}
    return {"source": "dukascopy", "timeframe": timeframe, "rows": total_rows, "partitions": len(partitions)}


# ---------------------------------------------------------------------------
# 2. Bitfinex Public API — tXAUT:USD 1m candles
# ---------------------------------------------------------------------------

def ingest_bitfinex_xaut(start_date: str, end_date: str) -> dict:
    """Fetch Tether Gold (tXAUT:USD) 1m candles from Bitfinex public API and store as ZSTD Parquet."""
    s_ms = int(datetime.combine(date.fromisoformat(start_date), datetime.min.time(), UTC).timestamp() * 1000)
    e_ms = int(datetime.combine(date.fromisoformat(end_date), datetime.max.time(), UTC).timestamp() * 1000)
    url = "https://api-pub.bitfinex.com/v2/candles/trade:1m:tXAUT:USD/hist"

    rows_by_ts: dict[int, tuple[float, float, float, float, float]] = {}
    cur_end = e_ms
    with httpx.Client(timeout=20.0) as client:
        while cur_end > s_ms:
            resp = client.get(url, params={"start": s_ms, "end": cur_end, "limit": 10000, "sort": -1})
            if resp.status_code == 429:
                time.sleep(3.0)
                continue
            resp.raise_for_status()
            batch = resp.json()
            if not batch:
                break
            oldest_ms = batch[-1][0]
            for item in batch:
                ts_s = int(item[0] // 1000)
                # Bitfinex format: [MTS, OPEN, CLOSE, HIGH, LOW, VOLUME]
                o, c, h, l, v = float(item[1]), float(item[2]), float(item[3]), float(item[4]), float(item[5])
                if o > 0 and h >= l and c > 0:
                    rows_by_ts[ts_s] = (o, h, l, c, v)
            if oldest_ms >= cur_end:
                break
            cur_end = oldest_ms - 1
            time.sleep(0.6)

    if not rows_by_ts:
        return {"source": "bitfinex", "rows": 0, "partitions": 0}

    by_month: dict[str, list[tuple[int, float, float, float, float, float, int]]] = {}
    for ts_s in sorted(rows_by_ts):
        o, h, l, c, v = rows_by_ts[ts_s]
        mkey = datetime.fromtimestamp(ts_s, UTC).strftime("%Y-%m")
        by_month.setdefault(mkey, []).append((ts_s, o, h, l, c, v, ts_s + 60))

    dest_dir = data.root() / "candles" / "index" / "XAUT_BITFINEX"
    dest_dir.mkdir(parents=True, exist_ok=True)
    partitions: dict[str, str] = {}
    con = duckdb.connect()
    try:
        for mkey, mrows in sorted(by_month.items()):
            con.execute("CREATE OR REPLACE TEMP TABLE tmp_bfx (time_s BIGINT, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE, available_s BIGINT)")
            con.executemany("INSERT INTO tmp_bfx VALUES (?, ?, ?, ?, ?, ?, ?)", mrows)
            fname, _cnt = _write_parquet_from_sql(con, "SELECT * FROM tmp_bfx ORDER BY time_s ASC", dest_dir, mkey)
            if fname:
                partitions[mkey] = fname
    finally:
        con.close()

    _update_manifest("index", "XAUT_BITFINEX", partitions, [[s_ms // 1000, e_ms // 1000]])
    return {"source": "bitfinex", "symbol": "tXAUT:USD", "rows": len(rows_by_ts), "partitions": len(partitions)}


# ---------------------------------------------------------------------------
# 3. MetaTrader 5 (XM Broker — Windows/Wine MT5 terminal)
# ---------------------------------------------------------------------------

def ingest_mt5(symbol: str, start_date: str, end_date: str, timeframe: str = "tick") -> dict:
    """Pull direct broker ticks/bars from MetaTrader 5 (XM Broker) and store ZSTD Parquet."""
    try:
        import MetaTrader5 as mt5  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "MetaTrader5 Python package is only available on Windows with an active MT5 terminal (e.g. XM Broker). "
            "Run this command on your Windows MT5 machine and copy the resulting gold-data/ files, or use `dukascopy` on macOS/Linux."
        ) from exc

    if not mt5.initialize():
        raise RuntimeError(f"mt5.initialize() failed: {mt5.last_error()}")
    try:
        utc_from = datetime.combine(date.fromisoformat(start_date), datetime.min.time(), UTC)
        utc_to = datetime.combine(date.fromisoformat(end_date), datetime.max.time(), UTC)
        con = duckdb.connect()
        try:
            if timeframe == "tick":
                ticks = mt5.copy_ticks_range(symbol, utc_from, utc_to, mt5.COPY_TICKS_ALL)
                if ticks is None or len(ticks) == 0:
                    return {"source": "mt5", "symbol": symbol, "rows": 0}
                rows = [
                    (int(t["time_msc"]), float(t["ask"]), float(t["bid"]), float(t["volume_real"]), float(t["volume_real"]))
                    for t in ticks
                    if float(t["ask"]) > 0 and float(t["bid"]) > 0
                ]
                con.execute("CREATE TEMP TABLE tmp_mt5 (ts_ms BIGINT, ask_price DOUBLE, bid_price DOUBLE, ask_volume DOUBLE, bid_volume DOUBLE)")
                con.executemany("INSERT INTO tmp_mt5 VALUES (?, ?, ?, ?, ?)", rows)
                dest_dir = data.root() / "ticks" / f"{symbol}_XM"
                month_key = utc_from.strftime("%Y-%m")
                fname, cnt = _write_parquet_from_sql(con, "SELECT * FROM tmp_mt5 ORDER BY ts_ms ASC", dest_dir, month_key)
                return {"source": "mt5", "symbol": symbol, "timeframe": "tick", "rows": cnt, "file": fname}
            else:
                rates = mt5.copy_rates_range(symbol, mt5.TIMEFRAME_M1, utc_from, utc_to)
                if rates is None or len(rates) == 0:
                    return {"source": "mt5", "symbol": symbol, "rows": 0}
                rows = [
                    (int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]), float(r["tick_volume"]), int(r["time"]) + 60)
                    for r in rates
                ]
                con.execute("CREATE TEMP TABLE tmp_mt5_m1 (time_s BIGINT, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE, available_s BIGINT)")
                con.executemany("INSERT INTO tmp_mt5_m1 VALUES (?, ?, ?, ?, ?, ?, ?)", rows)
                dest_dir = data.root() / "candles" / "trade" / f"{symbol}_XM"
                month_key = utc_from.strftime("%Y-%m")
                fname, cnt = _write_parquet_from_sql(con, "SELECT * FROM tmp_mt5_m1 ORDER BY time_s ASC", dest_dir, month_key)
                return {"source": "mt5", "symbol": symbol, "timeframe": "m1", "rows": cnt, "file": fname}
        finally:
            con.close()
    finally:
        mt5.shutdown()


# ---------------------------------------------------------------------------
# 4. Unify all Gold Futures / Spot 1m sources into XAUTUSD
# ---------------------------------------------------------------------------

def unify_futures() -> dict:
    """Merge Dukascopy XAUUSD, Bitfinex tXAUT:USD, and Delta XAUTUSD into a unified XAUTUSD archive."""
    root = data.root()
    # Priority order: Dukascopy XAUUSD (1) < Bitfinex tXAUT:USD (2) < Delta XAUTUSD (3)
    sources = [
        (1, root / "candles" / "trade" / "XAUUSD"),
        (2, root / "candles" / "index" / "XAUT_BITFINEX"),
        (3, root / "candles" / "trade" / "XAUTUSD"),
    ]
    selects: list[str] = []
    params: list = []
    for prio, folder in sources:
        files = sorted(str(p) for p in folder.glob("*.parquet")) if folder.is_dir() else []
        if files:
            selects.append(
                f"SELECT time_s, open, high, low, close, volume, available_s, {prio} AS prio "
                "FROM read_parquet(?) WHERE time_s > 0 AND open > 0 AND high >= low AND close > 0"
            )
            params.append(files)

    if not selects:
        return {"status": "empty", "rows": 0}

    union_sql = " UNION ALL ".join(selects)
    dest_dir = root / "candles" / "trade" / "XAUTUSD"
    con = duckdb.connect()
    partitions: dict[str, str] = {}
    total_rows = 0
    min_ts = None
    max_ts = None
    try:
        con.execute(
            f"""
            CREATE TEMP TABLE unified_xaut AS
            SELECT
                time_s,
                arg_max(open, prio) AS open,
                arg_max(high, prio) AS high,
                arg_max(low, prio) AS low,
                arg_max(close, prio) AS close,
                arg_max(volume, prio) AS volume,
                arg_max(available_s, prio) AS available_s,
                strftime(to_timestamp(time_s), '%Y-%m') AS month_key
            FROM ({union_sql})
            GROUP BY time_s
            ORDER BY time_s ASC
            """,
            params,
        )
        months = [r[0] for r in con.execute("SELECT DISTINCT month_key FROM unified_xaut ORDER BY 1").fetchall()]
        for mkey in months:
            fname, cnt = _write_parquet_from_sql(
                con,
                f"SELECT time_s, open, high, low, close, volume, available_s FROM unified_xaut WHERE month_key = '{mkey}' ORDER BY time_s ASC",
                dest_dir,
                mkey,
            )
            if fname:
                partitions[mkey] = fname
                total_rows += cnt
        bounds = con.execute("SELECT min(time_s), max(time_s) FROM unified_xaut").fetchone()
        min_ts, max_ts = bounds[0], bounds[1]
    finally:
        con.close()

    _update_manifest("trade", "XAUTUSD", partitions, [[int(min_ts), int(max_ts)]] if min_ts and max_ts else [])
    snap = data.create_snapshot("XAUTUSD", ".DEXAUTUSD")
    return {
        "symbol": "XAUTUSD",
        "rows": total_rows,
        "partitions": len(partitions),
        "snapshot_id": snap["id"],
        "start_utc": datetime.fromtimestamp(int(min_ts), UTC).strftime("%Y-%m-%d %H:%M") if min_ts else None,
        "end_utc": datetime.fromtimestamp(int(max_ts), UTC).strftime("%Y-%m-%d %H:%M") if max_ts else None,
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="External Gold historical data ingestion")
    sub = ap.add_subparsers(dest="source", required=True)

    p_duka = sub.add_parser("dukascopy", help="Download XAUUSD from Dukascopy via npx dukascopy-node")
    p_duka.add_argument("--from", dest="start_date", required=True, help="YYYY-MM-DD")
    p_duka.add_argument("--to", dest="end_date", required=True, help="YYYY-MM-DD")
    p_duka.add_argument("--timeframe", choices=["m1", "tick"], default="m1")

    p_bfx = sub.add_parser("bitfinex", help="Download XAUT/USD 1m candles from Bitfinex public API")
    p_bfx.add_argument("--from", dest="start_date", required=True, help="YYYY-MM-DD")
    p_bfx.add_argument("--to", dest="end_date", required=True, help="YYYY-MM-DD")

    p_mt5 = sub.add_parser("mt5", help="Pull XAUUSD ticks/1m bars from MetaTrader 5 (XM Broker on Windows)")
    p_mt5.add_argument("--symbol", default="XAUUSD")
    p_mt5.add_argument("--from", dest="start_date", required=True, help="YYYY-MM-DD")
    p_mt5.add_argument("--to", dest="end_date", required=True, help="YYYY-MM-DD")
    p_mt5.add_argument("--timeframe", choices=["m1", "tick"], default="tick")

    sub.add_parser("unify-futures", help="Merge all Gold 1m sources into unified XAUTUSD archive + snapshot")

    args = ap.parse_args(argv)
    if args.source == "dukascopy":
        if not shutil.which("npx"):
            print("npx is required for dukascopy-node", file=sys.stderr)
            return 1
        res = ingest_dukascopy(args.start_date, args.end_date, args.timeframe)
    elif args.source == "bitfinex":
        res = ingest_bitfinex_xaut(args.start_date, args.end_date)
    elif args.source == "unify-futures":
        res = unify_futures()
    else:
        res = ingest_mt5(args.symbol, args.start_date, args.end_date, args.timeframe)
    print(json.dumps(res, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
