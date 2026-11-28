"""Combine all BTC options tick & candle sources into unified offline DuckDB archives in options-data/."""

import argparse
import asyncio
import csv
import os
import sys
from contextlib import closing
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.services.tick_import import convert


def build_delta_ticks(options_dir: Path, recent_csv: Path, target_db: Path, *, rebuild_from_csv: bool = False):
    updates = [recent_csv] if recent_csv.is_file() and recent_csv.stat().st_size > 60 else ()
    if target_db.is_file() and not rebuild_from_csv:
        if not updates:
            print(f"[Build Delta Ticks] {target_db} already up to date; no recent CSV updates found")
            return
        print(f"[Build Delta Ticks] Merging {len(updates)} recent CSV(s) into {target_db}")
        convert(Path("/nonexistent"), target_db, updates=updates, base_db=target_db)
    else:
        print(f"[Build Delta Ticks] Converting {options_dir} + {len(updates)} recent CSV(s) -> {target_db}")
        convert(options_dir, target_db, updates=updates)
    with closing(duckdb.connect(str(target_db), read_only=True)) as db:
        rows, contracts, mn, mx, buckets = db.execute(
            """
            SELECT count(*), count(DISTINCT symbol), min(traded_at), max(traded_at),
                   (SELECT count(*) FROM archive_buckets)
            FROM ticks
            """
        ).fetchone()
    print(f"[Build Delta Ticks] Done: {rows:,} ticks, {contracts:,} contracts, {buckets:,} 15m buckets ({mn} to {mx} UTC)")


def build_deribit_ticks(existing_db: Path, staging_dir: Path, target_db: Path):
    parquets = sorted(str(p) for p in staging_dir.glob("deribit_*.parquet"))
    print(f"[Build Deribit Ticks] Merging {existing_db} + {len(parquets)} parquet file(s) -> {target_db}")
    target_db.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="deribit-merge-", dir=target_db.parent) as tmpdir:
        staged = Path(tmpdir) / target_db.name
        with closing(duckdb.connect(str(staged), config={"memory_limit": "3GB", "threads": 4})) as db:
            escaped_existing = str(existing_db).replace("'", "''")
            db.execute(f"ATTACH '{escaped_existing}' AS old_db (READ_ONLY)")
            db.execute(
                """
                CREATE TEMP TABLE all_raw AS
                SELECT expiry, instrument, symbol, traded_at, trade_id, trade_seq,
                       price, index_price, amount, direction, special_trade, source_file, past_expiry
                FROM old_db.ticks
                """
            )
            db.execute("DETACH old_db")
            if parquets:
                db.execute(
                    """
                    INSERT INTO all_raw
                    SELECT expiry, instrument, symbol, traded_at, trade_id, trade_seq,
                           price, index_price, amount, direction, special_trade, source_file, past_expiry
                    FROM read_parquet(?)
                    """,
                    [parquets],
                )
            db.execute(
                """
                CREATE TABLE ticks AS
                SELECT * FROM all_raw
                QUALIFY row_number() OVER (PARTITION BY trade_id ORDER BY traded_at, source_file) = 1
                ORDER BY expiry, symbol, traded_at, trade_id
                """
            )
            db.execute("DROP TABLE all_raw")
            rows, unique_ids, invalid = db.execute(
                """
                SELECT count(*), count(DISTINCT trade_id), count_if(
                    expiry IS NULL OR traded_at IS NULL OR instrument IS NULL
                    OR NOT regexp_full_match(instrument, 'BTC-[0-9]{1,2}[A-Z]{3}[0-9]{2}-[0-9]+([.][0-9]+)?-[CP]')
                    OR trade_seq IS NULL OR price IS NULL OR price <= 0
                    OR index_price IS NULL OR index_price <= 0
                    OR amount IS NULL OR amount < 0
                    OR direction NOT IN ('buy', 'sell')
                ) FROM ticks
                """
            ).fetchone()
            if not rows or invalid or rows != unique_ids:
                raise ValueError(f"Deribit merge failed validation: rows={rows}, unique={unique_ids}, invalid={invalid}")
            db.execute(
                """
                CREATE TABLE contracts AS
                SELECT expiry, instrument, symbol,
                       split_part(symbol, '-', 1) AS side,
                       split_part(symbol, '-', 3)::DECIMAL(18,8) AS strike,
                       min(traded_at) AS first_trade, max(traded_at) AS last_trade,
                       count(*) AS trades
                FROM ticks GROUP BY ALL
                ORDER BY expiry, strike, side
                """
            )
            db.execute(
                """
                CREATE TABLE source_files AS
                SELECT source_file, count(*) AS rows,
                       min(traded_at) AS first_trade, max(traded_at) AS last_trade
                FROM ticks GROUP BY 1 ORDER BY first_trade
                """
            )
            db.execute(
                """
                CREATE TABLE archive_buckets AS
                SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket,
                       count(*) AS total_trades,
                       count_if(NOT special_trade AND NOT past_expiry) AS regular_trades
                FROM ticks GROUP BY 1 ORDER BY 1
                """
            )
            db.execute("CHECKPOINT")
            mn, mx = db.execute("SELECT min(traded_at), max(traded_at) FROM ticks").fetchone()
        os.replace(staged, target_db)
    print(f"[Build Deribit Ticks] Done: {rows:,} unique ticks ({mn} to {mx} UTC)")


def build_delta_candles(index_pq: Path, gap_candles_pq: Path, legacy_gz: Path, target_db: Path):
    print(f"[Build Delta Candles] Building {target_db}...")
    target_db.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="candles-merge-", dir=target_db.parent) as tmpdir:
        staged = Path(tmpdir) / target_db.name
        with closing(duckdb.connect(str(staged), config={"memory_limit": "2GB", "threads": 4})) as db:
            db.execute(
                """
                CREATE TABLE index_1m AS
                SELECT DISTINCT time_utc, open, high, low, close
                FROM read_parquet(?)
                ORDER BY time_utc
                """,
                [str(index_pq)],
            )
            db.execute(
                """
                CREATE TEMP TABLE raw_candles AS
                SELECT expiry, symbol, side, strike, candle_type, time_utc, open, high, low, close, volume
                FROM read_parquet(?)
                """,
                [str(gap_candles_pq)],
            )
            if legacy_gz.is_file():
                db.execute(
                    """
                    INSERT INTO raw_candles
                    SELECT expiry_date::DATE AS expiry,
                           symbol,
                           split_part(symbol, '-', 1) AS side,
                           split_part(symbol, '-', 3)::DOUBLE AS strike,
                           'trade' AS candle_type,
                           (TIMESTAMP '1970-01-01 00:00:00' + (time_utc_epoch_s::BIGINT * INTERVAL '1 second')) AS time_utc,
                           open::DOUBLE, high::DOUBLE, low::DOUBLE, close::DOUBLE,
                           coalesce(volume::DOUBLE, 0.0) AS volume
                    FROM read_csv(?, header=true)
                    WHERE symbol != '.DEXBTUSD'
                    """,
                    [str(legacy_gz)],
                )
            db.execute(
                """
                CREATE TABLE candles_1m AS
                SELECT expiry, symbol, side, strike, candle_type, time_utc,
                       open, high, low, close, volume
                FROM raw_candles
                QUALIFY row_number() OVER (
                    PARTITION BY symbol, candle_type, time_utc
                    ORDER BY volume DESC
                ) = 1
                ORDER BY expiry, symbol, candle_type, time_utc
                """
            )
            db.execute("DROP TABLE raw_candles")
            db.execute(
                """
                CREATE TABLE candle_coverage AS
                SELECT expiry, candle_type, count(DISTINCT symbol) AS contracts,
                       count(*) AS bars, count_if(volume > 0) AS active_bars,
                       min(time_utc) AS first_utc, max(time_utc) AS last_utc
                FROM candles_1m GROUP BY 1, 2 ORDER BY 1, 2
                """
            )
            db.execute("CHECKPOINT")
            idx_cnt = db.execute("SELECT count(*) FROM index_1m").fetchone()[0]
            c_cnt, c_syms, c_exps = db.execute(
                "SELECT count(*), count(DISTINCT symbol), count(DISTINCT expiry) FROM candles_1m"
            ).fetchone()
        os.replace(staged, target_db)
    print(f"[Build Delta Candles] Done: {idx_cnt:,} index bars, {c_cnt:,} option 1m bars across {c_syms:,} contracts and {c_exps} expiries")


THIN_LIQUIDITY_EXPIRIES = {
    date.fromisoformat(d)
    for d in (
        "2024-04-02", "2024-04-05", "2024-04-06", "2024-04-10", "2024-04-11",
        "2024-04-28", "2024-04-29", "2024-05-07", "2024-05-08", "2024-05-09",
        "2024-05-14", "2024-05-15", "2024-05-28", "2024-05-29", "2024-07-03",
        "2024-07-04", "2024-07-18", "2024-07-19", "2024-09-23", "2024-09-24",
        "2024-10-11", "2024-10-12", "2024-10-24", "2024-10-25", "2024-11-12",
        "2024-11-13", "2024-11-26", "2024-11-27", "2024-12-05", "2024-12-06",
        "2025-01-18", "2025-01-19", "2025-01-31", "2025-02-01", "2025-02-03",
        "2025-02-04", "2025-04-01", "2025-04-02", "2025-04-03", "2025-04-04",
        "2025-05-22", "2025-05-23", "2026-11-06", "2026-11-21",
    )
}


def fill_candle_gaps(trades_db: Path, candles_db: Path):
    """Fetch any remaining missing strike bands (1m trade/mark) + latest .DEXBTUSD bars into delta_candles_1m.duckdb."""
    delta_url = "https://api.india.delta.exchange"

    with closing(duckdb.connect(str(trades_db), read_only=True)) as tdb:
        buckets = {r[0] for r in tdb.execute("SELECT bucket FROM archive_buckets").fetchall()}
    with closing(duckdb.connect(str(candles_db), read_only=True)) as cdb:
        last_idx = cdb.execute("SELECT max(time_utc) FROM index_1m").fetchone()[0]
        existing_pairs = set(
            cdb.execute("SELECT symbol, candle_type FROM candles_1m GROUP BY 1, 2 HAVING count(*) >= 400").fetchall()
        )
        idx_ranges = {}
        cur = date(2023, 12, 29)
        while cur <= date(2026, 11, 28):
            end_u = datetime(cur.year, cur.month, cur.day, 12, 0)
            start_u = end_u - timedelta(days=1)
            if cur in THIN_LIQUIDITY_EXPIRIES or any(
                (start_u + timedelta(minutes=15 * k)) not in buckets for k in range(96)
            ):
                row = cdb.execute(
                    "SELECT min(low), max(high) FROM index_1m WHERE time_utc >= ? AND time_utc < ?",
                    [start_u, end_u],
                ).fetchone()
                existing_strikes = {
                    int(r[0])
                    for r in cdb.execute("SELECT DISTINCT strike FROM candles_1m WHERE expiry = ?", [cur]).fetchall()
                }
                if row and row[0]:
                    idx_ranges[cur] = (float(row[0]), float(row[1]), existing_strikes)
            cur += timedelta(days=1)

    specs = []
    now_s = int(datetime.now(UTC).timestamp())
    for exp_d, (lo, hi, known_ks) in sorted(idx_ranges.items()):
        ks = set(known_ks)
        if exp_d < date(2024, 3, 25):
            for k in range(int((lo - 1000) // 500 * 500), int((hi + 1000) // 500 * 500) + 500, 500):
                if k > 0:
                    ks.add(k)
        if exp_d >= date(2024, 1, 20):
            for k in range(int((lo - 1000) // 200 * 200), int((hi + 1000) // 200 * 200) + 200, 200):
                if k > 0:
                    ks.add(k)
        exp_str = exp_d.strftime("%d%m%y")
        end_dt = datetime(exp_d.year, exp_d.month, exp_d.day, 12, 0, tzinfo=UTC)
        end_s = min(int(end_dt.timestamp()), now_s)
        start_s = int((end_dt - timedelta(days=1)).timestamp())
        if start_s >= end_s:
            continue
        for k in sorted(ks):
            for side in ("C", "P"):
                sym = f"{side}-BTC-{k}-{exp_str}"
                if (sym, "trade") not in existing_pairs:
                    specs.append((exp_d.isoformat(), float(k), side, sym, sym, "trade", start_s, end_s))
                if (sym, "mark") not in existing_pairs:
                    specs.append((exp_d.isoformat(), float(k), side, sym, f"MARK:{sym}", "mark", start_s, end_s))

    stage_opt_pq = candles_db.parent / "_gap_fill_opt.parquet"
    stage_idx_pq = candles_db.parent / "_gap_fill_idx.parquet"

    with TemporaryDirectory(prefix="candles-fill-", dir=candles_db.parent) as tmpdir:
        tmp = Path(tmpdir)
        opt_csv = tmp / "opt.csv"
        idx_csv = tmp / "idx.csv"

        async def download():
            async def fetch(client, symbol, start_s, end_s, sem):
                for attempt in range(6):
                    try:
                        async with sem:
                            r = await client.get(
                                "/v2/history/candles",
                                params={"symbol": symbol, "resolution": "1m", "start": start_s, "end": end_s},
                            )
                        if r.status_code == 429 or r.status_code >= 500:
                            await asyncio.sleep(min(10.0, 0.3 * (2**attempt)))
                            continue
                        if r.status_code in (400, 404):
                            return []
                        r.raise_for_status()
                        return r.json().get("result") or []
                    except (httpx.HTTPError, ValueError):
                        await asyncio.sleep(min(10.0, 0.3 * (2**attempt)))
                return []

            sem = asyncio.Semaphore(8)
            idx_cnt = opt_cnt = 0
            async with httpx.AsyncClient(base_url=delta_url, timeout=20) as client:
                with idx_csv.open("w", newline="") as fi:
                    wi = csv.writer(fi)
                    wi.writerow(["time_utc", "open", "high", "low", "close"])
                    if last_idx is not None:
                        idx_start = int(last_idx.replace(tzinfo=UTC).timestamp())
                        for c in await fetch(client, ".DEXBTUSD", idx_start, now_s, sem):
                            wi.writerow([
                                datetime.fromtimestamp(int(c["time"]), UTC).replace(tzinfo=None).isoformat(sep=" "),
                                float(c["open"]), float(c["high"]), float(c["low"]), float(c["close"]),
                            ])
                            idx_cnt += 1
                print(f"[Fill Candle Gaps] Probing {len(specs):,} missing series (+ {idx_cnt} new index bars)...")
                with opt_csv.open("w", newline="") as fo:
                    wo = csv.writer(fo)
                    wo.writerow(["expiry", "symbol", "side", "strike", "candle_type", "time_utc", "open", "high", "low", "close", "volume"])
                    for i in range(0, len(specs), 500):
                        chunk = specs[i : i + 500]
                        results = await asyncio.gather(*(fetch(client, s[4], s[6], s[7], sem) for s in chunk))
                        for spec, candles in zip(chunk, results):
                            exp_s, strike, side, sym, _, ctype, _, _ = spec
                            for c in candles:
                                ts = datetime.fromtimestamp(int(c["time"]), UTC).replace(tzinfo=None).isoformat(sep=" ")
                                wo.writerow([
                                    exp_s, sym, side, strike, ctype, ts,
                                    float(c["open"]), float(c["high"]), float(c["low"]), float(c["close"]),
                                    float(c["volume"]) if c.get("volume") is not None else 0.0,
                                ])
                                opt_cnt += 1
                        if (i // 500) % 4 == 0 or i + 500 >= len(specs):
                            print(f"  Progress: {min(i + 500, len(specs))}/{len(specs)} ({opt_cnt:,} new bars)")
            return idx_cnt, opt_cnt

        if not (stage_opt_pq.is_file() and stage_idx_pq.is_file()):
            idx_cnt, opt_cnt = asyncio.run(download())
            with closing(duckdb.connect(":memory:", config={"memory_limit": "2GB", "threads": 2})) as conv:
                conv.execute(
                    f"""
                    COPY (
                        SELECT time_utc::TIMESTAMP AS time_utc, open::DOUBLE AS open, high::DOUBLE AS high, low::DOUBLE AS low, close::DOUBLE AS close
                        FROM read_csv('{idx_csv}', header=true, columns={{'time_utc': 'VARCHAR', 'open': 'DOUBLE', 'high': 'DOUBLE', 'low': 'DOUBLE', 'close': 'DOUBLE'}})
                    ) TO '{stage_idx_pq}' (FORMAT PARQUET, COMPRESSION ZSTD)
                    """
                )
                conv.execute(
                    f"""
                    COPY (
                        SELECT expiry::DATE AS expiry, symbol::VARCHAR AS symbol, side::VARCHAR AS side,
                               strike::DOUBLE AS strike, candle_type::VARCHAR AS candle_type,
                               time_utc::TIMESTAMP AS time_utc, open::DOUBLE AS open,
                               high::DOUBLE AS high, low::DOUBLE AS low, close::DOUBLE AS close,
                               volume::DOUBLE AS volume
                        FROM read_csv('{opt_csv}', header=true, columns={{'expiry': 'VARCHAR', 'symbol': 'VARCHAR', 'side': 'VARCHAR', 'strike': 'DOUBLE', 'candle_type': 'VARCHAR', 'time_utc': 'VARCHAR', 'open': 'DOUBLE', 'high': 'DOUBLE', 'low': 'DOUBLE', 'close': 'DOUBLE', 'volume': 'DOUBLE'}})
                    ) TO '{stage_opt_pq}' (FORMAT PARQUET, COMPRESSION ZSTD)
                    """
                )
        else:
            with closing(duckdb.connect(":memory:")) as conv:
                idx_cnt = conv.execute(f"SELECT count(*) FROM read_parquet('{stage_idx_pq}')").fetchone()[0]
                opt_cnt = conv.execute(f"SELECT count(*) FROM read_parquet('{stage_opt_pq}')").fetchone()[0]
        opt_csv.unlink(missing_ok=True)
        idx_csv.unlink(missing_ok=True)

        staged = tmp / candles_db.name
        duck_tmp = tmp / "spill"
        duck_tmp.mkdir()
        with closing(
            duckdb.connect(
                str(staged),
                config={"memory_limit": "3GB", "threads": 1, "preserve_insertion_order": False, "temp_directory": str(duck_tmp)},
            )
        ) as db:
            escaped = str(candles_db).replace("'", "''")
            db.execute(f"ATTACH '{escaped}' AS old_c (READ_ONLY)")
            db.execute(
                f"""
                CREATE TABLE index_1m AS
                SELECT time_utc, open, high, low, close FROM (
                    SELECT time_utc, open, high, low, close FROM old_c.index_1m
                    UNION ALL
                    SELECT * FROM read_parquet('{stage_idx_pq}')
                )
                QUALIFY row_number() OVER (PARTITION BY time_utc ORDER BY close) = 1
                ORDER BY time_utc
                """
            )
            db.execute(
                """
                CREATE TABLE candles_1m (
                    expiry DATE, symbol VARCHAR, side VARCHAR, strike DOUBLE, candle_type VARCHAR,
                    time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE
                )
                """
            )
            slices = (
                "expiry < DATE '2024-07-01'",
                "expiry >= DATE '2024-07-01' AND expiry < DATE '2025-07-01'",
                "expiry >= DATE '2025-07-01' AND expiry < DATE '2026-07-01'",
                "expiry >= DATE '2026-07-01' AND expiry < DATE '2026-10-01'",
                "expiry >= DATE '2026-10-01'",
            )
            for cond in slices:
                db.execute(
                    f"""
                    INSERT INTO candles_1m
                    SELECT expiry, symbol, side, strike, candle_type, time_utc, open, high, low, close, volume FROM (
                        SELECT expiry, symbol, side, strike, candle_type, time_utc, open, high, low, close, volume
                        FROM old_c.candles_1m WHERE {cond}
                        UNION ALL
                        SELECT * FROM read_parquet('{stage_opt_pq}') WHERE {cond}
                    )
                    QUALIFY row_number() OVER (PARTITION BY symbol, candle_type, time_utc ORDER BY volume DESC) = 1
                    ORDER BY expiry, symbol, candle_type, time_utc
                    """
                )
            db.execute("DETACH old_c")
            db.execute(
                """
                CREATE TABLE candle_coverage AS
                SELECT expiry, candle_type, count(DISTINCT symbol) AS contracts,
                       count(*) AS bars, count_if(volume > 0) AS active_bars,
                       min(time_utc) AS first_utc, max(time_utc) AS last_utc
                FROM candles_1m GROUP BY 1, 2 ORDER BY 1, 2
                """
            )
            db.execute("CHECKPOINT")
        os.replace(staged, candles_db)
    stage_opt_pq.unlink(missing_ok=True)
    stage_idx_pq.unlink(missing_ok=True)
    print(f"[Fill Candle Gaps] Added {opt_cnt:,} option bars and {idx_cnt:,} index bars -> {candles_db}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skip-delta-ticks", action="store_true")
    parser.add_argument("--rebuild-delta-csvs", action="store_true")
    parser.add_argument("--skip-deribit", action="store_true")
    parser.add_argument("--skip-candles", action="store_true")
    parser.add_argument("--fill-candle-gaps", action="store_true")
    args = parser.parse_args()

    stage = ROOT / "options-data" / "_staging"
    if args.fill_candle_gaps:
        fill_candle_gaps(
            ROOT / "options-data" / "trades.duckdb",
            ROOT / "options-data" / "delta_candles_1m.duckdb",
        )
        return
    if not args.skip_delta_ticks:
        build_delta_ticks(
            ROOT / "Options",
            stage / "BTC_recent_combined.csv",
            ROOT / "options-data" / "trades.duckdb",
            rebuild_from_csv=args.rebuild_delta_csvs,
        )
    if not args.skip_deribit:
        build_deribit_ticks(
            ROOT / "options-data" / "deribit.duckdb",
            stage / "deribit",
            ROOT / "options-data" / "deribit.duckdb",
        )
    if not args.skip_candles:
        build_delta_candles(
            stage / "delta_index_1m.parquet",
            stage / "delta_gap_candles_1m.parquet",
            ROOT / "btc-options-1m" / "delta-replay-gap-candles-20261128T062654Z.csv.gz",
            ROOT / "options-data" / "delta_candles_1m.duckdb",
        )


if __name__ == "__main__":
    main()
