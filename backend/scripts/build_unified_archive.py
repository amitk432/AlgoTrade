"""Build a single consolidated BTC options & index DuckDB archive.

Combines:
- options-data/deribit_daily_usd.duckdb (legacy USD-converted option ticks & 1m index)
- options-data/trades.duckdb (option trade ticks & contracts)
- options-data/delta_candles_1m.duckdb (1m option candles & 1m index)

into one atomic file: options-data/btc_archive.duckdb.
Source files are opened READ_ONLY and left untouched on disk.
"""
from __future__ import annotations

import argparse
from pathlib import Path

import duckdb

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ARCHIVE_DIR = REPO_ROOT / "options-data"


def build_unified_archive(archive_dir: Path = DEFAULT_ARCHIVE_DIR) -> Path:
    deribit_path = archive_dir / "deribit_daily_usd.duckdb"
    trades_path = archive_dir / "trades.duckdb"
    candles_path = archive_dir / "delta_candles_1m.duckdb"
    out_path = archive_dir / "btc_archive.duckdb"
    tmp_path = archive_dir / "btc_archive.duckdb.tmp"
    cache_path = archive_dir / "completeness_cache.json"

    for required in (deribit_path, trades_path, candles_path):
        if not required.is_file():
            raise FileNotFoundError(f"Missing source archive: {required}")

    if tmp_path.exists():
        tmp_path.unlink()

    con = duckdb.connect(str(tmp_path))
    try:
        con.execute("PRAGMA threads=4")
        con.execute(f"ATTACH '{deribit_path.as_posix()}' AS src_deribit (READ_ONLY)")
        con.execute(f"ATTACH '{trades_path.as_posix()}' AS src_trades (READ_ONLY)")
        con.execute(f"ATTACH '{candles_path.as_posix()}' AS src_candles (READ_ONLY)")

        print("[build_unified_archive] Merging ticks...")
        con.execute(
            """
            CREATE TABLE ticks AS
            SELECT
                expiry,
                symbol,
                traded_at,
                CAST(price AS DECIMAL(18, 8)) AS price,
                size,
                sequence
            FROM src_deribit.ticks
            UNION ALL
            SELECT
                expiry,
                symbol,
                traded_at,
                price,
                size,
                sequence
            FROM src_trades.ticks
            ORDER BY expiry, symbol, traded_at, sequence
            """
        )

        print("[build_unified_archive] Merging and deduplicating candles_1m...")
        con.execute(
            """
            CREATE TABLE candles_1m AS
            WITH ranked AS (
                SELECT
                    expiry,
                    symbol,
                    side,
                    strike,
                    candle_type,
                    time_utc,
                    open,
                    high,
                    low,
                    close,
                    volume,
                    ROW_NUMBER() OVER (
                        PARTITION BY expiry, symbol, time_utc
                        ORDER BY CASE WHEN candle_type = 'trade' THEN 0 ELSE 1 END
                    ) AS rn
                FROM src_candles.candles_1m
            )
            SELECT
                expiry,
                symbol,
                side,
                strike,
                candle_type,
                time_utc,
                open,
                high,
                low,
                close,
                volume
            FROM ranked
            WHERE rn = 1
            ORDER BY expiry, symbol, time_utc
            """
        )

        print("[build_unified_archive] Merging index_1m...")
        con.execute(
            """
            CREATE TABLE index_1m AS
            SELECT time_utc, open, high, low, close
            FROM src_candles.index_1m
            UNION ALL
            SELECT
                d.time_utc,
                CAST(d.close AS DOUBLE) AS open,
                CAST(d.close AS DOUBLE) AS high,
                CAST(d.close AS DOUBLE) AS low,
                CAST(d.close AS DOUBLE) AS close
            FROM src_deribit.index_1m d
            LEFT JOIN src_candles.index_1m c ON c.time_utc = d.time_utc
            WHERE c.time_utc IS NULL
            ORDER BY time_utc
            """
        )

        print("[build_unified_archive] Merging contracts and buckets...")
        con.execute(
            """
            CREATE TABLE contracts AS
            SELECT expiry, symbol, side, strike, first_trade, last_trade
            FROM src_deribit.contracts
            UNION ALL
            SELECT expiry, symbol, side, strike, first_trade, last_trade
            FROM src_trades.contracts
            ORDER BY expiry, symbol
            """
        )

        con.execute(
            """
            CREATE TABLE archive_buckets AS
            SELECT bucket, SUM(ticks)::BIGINT AS ticks
            FROM (
                SELECT bucket, regular_trades AS ticks FROM src_deribit.archive_buckets
                UNION ALL
                SELECT bucket, ticks FROM src_trades.archive_buckets
            )
            GROUP BY bucket
            ORDER BY bucket
            """
        )

        con.execute(
            """
            CREATE TABLE source_files AS
            SELECT
                'btc_archive' AS source_file,
                COUNT(*)::BIGINT AS rows,
                MIN(traded_at) AS first_trade,
                MAX(traded_at) AS last_trade
            FROM ticks
            """
        )

        summary = con.execute(
            """
            SELECT
                (SELECT COUNT(*) FROM ticks) AS tick_rows,
                (SELECT COUNT(*) FROM candles_1m) AS candle_rows,
                (SELECT COUNT(*) FROM index_1m) AS index_rows,
                (SELECT COUNT(*) FROM contracts) AS contract_rows,
                (SELECT COUNT(DISTINCT d) FROM (
                    SELECT expiry AS d FROM contracts
                    UNION
                    SELECT expiry AS d FROM candles_1m
                )) AS covered_days,
                (SELECT MIN(d) FROM (
                    SELECT expiry AS d FROM contracts
                    UNION
                    SELECT expiry AS d FROM candles_1m
                )) AS min_expiry,
                (SELECT MAX(d) FROM (
                    SELECT expiry AS d FROM contracts
                    UNION
                    SELECT expiry AS d FROM candles_1m
                )) AS max_expiry
            """
        ).fetchone()
    finally:
        con.close()

    tmp_path.replace(out_path)
    if cache_path.is_file():
        cache_path.unlink()

    print(
        f"[build_unified_archive] Wrote {out_path} ({out_path.stat().st_size / (1024**3):.2f} GiB) | "
        f"ticks={summary[0]:,} candles_1m={summary[1]:,} index_1m={summary[2]:,} "
        f"contracts={summary[3]:,} covered_days={summary[4]:,} span={summary[5]}..{summary[6]}"
    )
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--archive-dir",
        type=Path,
        default=DEFAULT_ARCHIVE_DIR,
        help="Directory containing source DuckDB files (default: options-data)",
    )
    args = parser.parse_args()
    build_unified_archive(args.archive_dir)


if __name__ == "__main__":
    main()
