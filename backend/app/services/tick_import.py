"""Build an atomic DuckDB snapshot from Delta option trades."""

import os
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

from app.core.analytics import duckdb_config


def convert(source, target, updates=(), *, base_db=None):
    files = sorted({str(path) for path in (*source.rglob("BTC_*.csv"), *updates)})
    has_base = base_db is not None and Path(base_db).is_file()
    if not files and not has_base:
        raise ValueError(f"No BTC option trade CSV files under {source}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="option-import-", dir=target.parent) as directory:
        staged = Path(directory) / target.name
        with closing(
            duckdb.connect(str(staged), config=duckdb_config(memory_limit="2GB", threads=4))
        ) as db:
            if files:
                db.execute(
                    """
                    CREATE TEMP TABLE incoming_ticks AS
                    SELECT CAST(strptime(split_part(product_symbol, '-', 4), '%d%m%y') AS DATE) AS expiry,
                           product_symbol AS symbol, timestamp AS traded_at, price, size, buyer_role,
                           row_number() OVER () AS sequence, filename AS source_file,
                           'csv:' || filename AS source_tag,
                           time_bucket(INTERVAL '15 minutes', timestamp) AS bucket
                    FROM read_csv(?, header = true, filename = true,
                        columns = {'product_symbol': 'VARCHAR', 'price': 'DECIMAL(18,8)',
                                   'size': 'DECIMAL(18,8)', 'timestamp': 'TIMESTAMP',
                                   'buyer_role': 'VARCHAR'})
                    """,
                    [files],
                )
            if has_base:
                escaped_base = str(base_db).replace("'", "''")
                db.execute(f"ATTACH '{escaped_base}' AS base_archive (READ_ONLY)")
                if files:
                    offset = db.execute(
                        "SELECT coalesce(max(sequence), 0) FROM incoming_ticks"
                    ).fetchone()[0]
                    db.execute(
                        """
                        INSERT INTO incoming_ticks
                        SELECT expiry, symbol, traded_at, price, size, buyer_role,
                               row_number() OVER () + ? AS sequence, source_file,
                               'base:' || source_file AS source_tag,
                               time_bucket(INTERVAL '15 minutes', traded_at) AS bucket
                        FROM base_archive.ticks
                        """,
                        [offset],
                    )
                else:
                    db.execute(
                        """
                        CREATE TEMP TABLE incoming_ticks AS
                        SELECT expiry, symbol, traded_at, price, size, buyer_role,
                               row_number() OVER () AS sequence, source_file,
                               'base:' || source_file AS source_tag,
                               time_bucket(INTERVAL '15 minutes', traded_at) AS bucket
                        FROM base_archive.ticks
                        """
                    )
                db.execute("DETACH base_archive")
            bad = db.execute(
                """
                SELECT count(*) FROM incoming_ticks
                WHERE symbol IS NULL
                   OR NOT regexp_full_match(symbol, '[CP]-BTC-[0-9]+([.][0-9]+)?-[0-9]{6}')
                   OR price IS NULL OR price < 0 OR size IS NULL OR size <= 0
                   OR traded_at IS NULL OR buyer_role IS NULL
                """
            ).fetchone()[0]
            if bad:
                raise ValueError(f"{bad} invalid trade rows in the archive inputs")
            db.execute(
                """
                CREATE TABLE ticks AS
                WITH overlapping AS (
                    SELECT bucket FROM incoming_ticks GROUP BY 1
                    HAVING count(DISTINCT source_tag) > 1
                ), numbered AS (
                    SELECT tick.*, row_number() OVER (
                        PARTITION BY source_tag, symbol, traded_at, price, size, buyer_role
                        ORDER BY sequence
                    ) AS occurrence
                    FROM incoming_ticks AS tick SEMI JOIN overlapping USING (bucket)
                ), deduplicated AS (
                    SELECT * EXCLUDE (bucket, source_tag, occurrence) FROM numbered
                    QUALIFY row_number() OVER (
                        PARTITION BY symbol, traded_at, price, size, buyer_role, occurrence
                        ORDER BY source_tag
                    ) = 1
                )
                SELECT tick.* EXCLUDE (bucket, source_tag) FROM incoming_ticks AS tick
                ANTI JOIN overlapping USING (bucket)
                UNION ALL SELECT * FROM deduplicated
                ORDER BY expiry, symbol, traded_at, sequence
                """
            )
            db.execute("DROP TABLE incoming_ticks")
            db.execute(
                """
                CREATE TABLE contracts AS
                SELECT expiry, symbol, split_part(symbol, '-', 1) AS side,
                       split_part(symbol, '-', 3)::DECIMAL(18,8) AS strike,
                       min(traded_at) AS first_trade, max(traded_at) AS last_trade
                FROM ticks GROUP BY ALL
                ORDER BY expiry, strike, side
                """
            )
            db.execute(
                """
                CREATE TABLE source_files AS
                SELECT source_file, count(*) AS rows, min(traded_at) AS first_trade,
                       max(traded_at) AS last_trade
                FROM ticks GROUP BY source_file ORDER BY first_trade
                """
            )
            db.execute(
                """
                CREATE TABLE archive_buckets AS
                SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket,
                       min(traded_at) AS first_trade, max(traded_at) AS last_trade,
                       count(*) AS ticks
                FROM ticks GROUP BY 1 ORDER BY 1
                """
            )
            db.execute("CHECKPOINT")
            report = db.execute(
                "SELECT count(*), sum(rows), min(first_trade), max(last_trade) FROM source_files"
            ).fetchone()
            if not report[1]:
                raise ValueError(f"No trade rows in {source}")
        os.replace(staged, target)
    print(
        f"Imported {report[1]:,} ticks from {report[0]} files ({report[2]} to {report[3]} UTC)"
    )
