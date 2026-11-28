"""Convert raw Deribit BTC option ticks into a USD-priced daily-expiry DuckDB archive.

Excludes pre-2020 weekly/monthly-only expiries, block/combo special trades, and
past-expiry prints, retaining the contiguous daily expiry history (2020-02-04
onward) with prices converted to USD (price_btc * index_price).
"""

import argparse
import os
from contextlib import closing
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT / "options-data" / "deribit.duckdb"
DEFAULT_OUTPUT = ROOT / "options-data" / "deribit_daily_usd.duckdb"
DAILY_START = date(2020, 2, 4)
DELTA_START = date(2023, 12, 29)


def convert_deribit_daily(
    source: Path = DEFAULT_SOURCE,
    output: Path = DEFAULT_OUTPUT,
    *,
    start_expiry: date = DAILY_START,
    end_expiry_exclusive: date = DELTA_START,
) -> dict:
    if not source.is_file():
        raise FileNotFoundError(f"Source Deribit archive not found: {source}")
    output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="deribit-usd-", dir=output.parent) as tmpdir:
        staged = Path(tmpdir) / output.name
        escaped_src = str(source).replace("'", "''")
        with closing(
            duckdb.connect(
                str(staged),
                config={"memory_limit": "2GB", "threads": 2, "preserve_insertion_order": False},
            )
        ) as db:
            db.execute(f"ATTACH '{escaped_src}' AS src (READ_ONLY)")
            db.execute(
                """
                CREATE TABLE ticks AS
                SELECT expiry,
                       symbol,
                       traded_at,
                       trade_id AS sequence,
                       round(price::DOUBLE * index_price::DOUBLE, 4)::DECIMAL(18,4) AS price,
                       price AS price_btc,
                       index_price::DECIMAL(18,2) AS index_price,
                       amount AS size
                FROM src.ticks
                WHERE expiry >= ?
                  AND expiry < ?
                  AND NOT special_trade
                  AND NOT past_expiry
                  AND price > 0
                  AND index_price > 0
                ORDER BY expiry, symbol, traded_at, trade_id
                """,
                [start_expiry, end_expiry_exclusive],
            )
            db.execute(
                """
                CREATE TABLE contracts AS
                SELECT expiry,
                       symbol,
                       split_part(symbol, '-', 1) AS side,
                       split_part(symbol, '-', 3)::DECIMAL(18,8) AS strike,
                       min(traded_at) AS first_trade,
                       max(traded_at) AS last_trade,
                       count(*) AS trades
                FROM ticks
                GROUP BY expiry, symbol
                ORDER BY expiry, strike, side
                """
            )
            db.execute(
                """
                CREATE TABLE index_1m AS
                SELECT date_trunc('minute', traded_at) AS time_utc,
                       arg_max(index_price, (traded_at, sequence)) AS close
                FROM ticks
                GROUP BY 1
                ORDER BY 1
                """
            )
            db.execute(
                """
                CREATE TABLE archive_buckets AS
                SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket,
                       count(*) AS regular_trades
                FROM ticks
                GROUP BY 1
                ORDER BY 1
                """
            )
            db.execute(
                """
                CREATE TABLE source_files AS
                SELECT 'deribit_daily_usd' AS source_file,
                       count(*) AS rows,
                       min(traded_at) AS first_trade,
                       max(traded_at) AS last_trade
                FROM ticks
                """
            )
            summary = db.execute(
                """
                SELECT count(*),
                       count(DISTINCT expiry),
                       min(expiry)::VARCHAR,
                       max(expiry)::VARCHAR,
                       min(traded_at)::VARCHAR,
                       max(traded_at)::VARCHAR,
                       (SELECT count(*) FROM index_1m)
                FROM ticks
                """
            ).fetchone()
            db.execute("CHECKPOINT")
        os.replace(staged, output)
    return {
        "output": str(output),
        "ticks": summary[0],
        "expiries": summary[1],
        "first_expiry": summary[2],
        "last_expiry": summary[3],
        "first_utc": summary[4],
        "last_utc": summary[5],
        "index_1m_bars": summary[6],
    }


if __name__ == "__main__":
    import json

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    print(json.dumps(convert_deribit_daily(args.source, args.output), indent=2))
