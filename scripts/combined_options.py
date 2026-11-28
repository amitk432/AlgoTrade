"""Unified cross-venue DuckDB query interface across Delta ticks, Deribit ticks, and Delta 1m candles."""

import argparse
import json
from contextlib import closing
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
OPTIONS_DATA = ROOT / "options-data"


def open_combined(root: Path = OPTIONS_DATA):
    """Return an in-memory DuckDB connection with unified views over all offline BTC options archives."""
    db = duckdb.connect(":memory:", config={"threads": 4})
    delta_db = root / "trades.duckdb"
    deribit_db = root / "deribit.duckdb"
    candles_db = root / "delta_candles_1m.duckdb"

    selects = []
    if delta_db.is_file():
        escaped = str(delta_db).replace("'", "''")
        db.execute(f"ATTACH '{escaped}' AS delta (READ_ONLY)")
        selects.append(
            """
            SELECT 'delta'::VARCHAR AS venue,
                   expiry,
                   expiry + INTERVAL '12 hours' AS expiry_utc,
                   symbol,
                   split_part(symbol, '-', 1) AS side,
                   split_part(symbol, '-', 3)::DOUBLE AS strike,
                   traded_at,
                   price::DOUBLE AS price_usd,
                   NULL::DOUBLE AS price_btc,
                   NULL::DOUBLE AS index_price_usd,
                   size::DOUBLE AS size,
                   buyer_role
            FROM delta.ticks
            """
        )
    if deribit_db.is_file():
        escaped = str(deribit_db).replace("'", "''")
        db.execute(f"ATTACH '{escaped}' AS deribit (READ_ONLY)")
        selects.append(
            """
            SELECT 'deribit'::VARCHAR AS venue,
                   expiry,
                   expiry + INTERVAL '8 hours' AS expiry_utc,
                   symbol,
                   split_part(symbol, '-', 1) AS side,
                   split_part(symbol, '-', 3)::DOUBLE AS strike,
                   traded_at,
                   round(price::DOUBLE * index_price::DOUBLE, 4) AS price_usd,
                   price::DOUBLE AS price_btc,
                   index_price::DOUBLE AS index_price_usd,
                   amount::DOUBLE AS size,
                   direction AS buyer_role
            FROM deribit.ticks
            WHERE NOT special_trade AND NOT past_expiry
            """
        )
    if selects:
        db.execute("CREATE VIEW combined_ticks AS " + " UNION ALL ".join(selects))

    if candles_db.is_file():
        escaped = str(candles_db).replace("'", "''")
        db.execute(f"ATTACH '{escaped}' AS candles (READ_ONLY)")
        db.execute("CREATE VIEW delta_candles_1m AS SELECT * FROM candles.candles_1m")
        db.execute("CREATE VIEW delta_index_1m AS SELECT * FROM candles.index_1m")
    return db


def summary(root: Path = OPTIONS_DATA):
    with closing(open_combined(root)) as db:
        venues = db.execute(
            """
            SELECT venue, count(*) AS ticks, count(DISTINCT symbol) AS contracts,
                   count(DISTINCT expiry) AS expiries,
                   count(DISTINCT traded_at::DATE) AS utc_days,
                   min(traded_at)::VARCHAR AS first_utc,
                   max(traded_at)::VARCHAR AS last_utc
            FROM combined_ticks
            GROUP BY 1 ORDER BY 1
            """
        ).fetchall()
        total = db.execute(
            """
            SELECT count(*), count(DISTINCT traded_at::DATE),
                   min(traded_at)::VARCHAR, max(traded_at)::VARCHAR
            FROM combined_ticks
            """
        ).fetchone()
        candles = db.execute(
            """
            SELECT (SELECT count(*) FROM delta_index_1m) AS index_bars,
                   (SELECT count(*) FROM delta_candles_1m) AS option_1m_bars,
                   (SELECT count(DISTINCT expiry) FROM delta_candles_1m) AS candle_expiries
            """
        ).fetchone()
    return {
        "combined_ticks_total": total[0],
        "combined_utc_days": total[1],
        "combined_first_utc": total[2],
        "combined_last_utc": total[3],
        "by_venue": [
            {
                "venue": v,
                "ticks": t,
                "contracts": c,
                "expiries": e,
                "utc_days": d,
                "first_utc": f,
                "last_utc": l,
            }
            for v, t, c, e, d, f, l in venues
        ],
        "delta_1m_candles": {
            "index_1m_bars": candles[0],
            "option_1m_bars": candles[1],
            "expiries_covered": candles[2],
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=OPTIONS_DATA)
    args = parser.parse_args()
    print(json.dumps(summary(args.root), indent=2))
