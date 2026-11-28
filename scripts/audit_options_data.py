"""Comprehensive completeness and integrity audit across all offline BTC options archives."""

import json
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
OPTIONS_DATA = ROOT / "options-data"


def audit_delta_ticks(db_path: Path):
    if not db_path.is_file():
        return {"present": False}
    with closing(duckdb.connect(str(db_path), read_only=True)) as db:
        rows, contracts, first, last, days = db.execute(
            """
            SELECT count(*), count(DISTINCT symbol), min(traded_at), max(traded_at),
                   count(DISTINCT traded_at::DATE)
            FROM ticks
            """
        ).fetchone()
        invalid = db.execute(
            """
            SELECT count(*) FROM ticks
            WHERE symbol IS NULL
               OR NOT regexp_full_match(symbol, '[CP]-BTC-[0-9]+([.][0-9]+)?-[0-9]{6}')
               OR price IS NULL OR price < 0 OR size IS NULL OR size <= 0
               OR traded_at IS NULL OR buyer_role IS NULL
            """
        ).fetchone()[0]
        expiries = db.execute("SELECT count(DISTINCT expiry), min(expiry), max(expiry) FROM contracts").fetchone()
        buckets_count = db.execute("SELECT count(*) FROM archive_buckets").fetchone()[0]

        daily = db.execute(
            """
            SELECT traded_at::DATE AS d, count(*) AS ticks,
                   count(DISTINCT time_bucket(INTERVAL '15 minutes', traded_at)) AS covered_buckets
            FROM ticks GROUP BY 1 ORDER BY 1
            """
        ).fetchall()
        day_map = {d: (cnt, b) for d, cnt, b in daily}

        full_missing_days = []
        partial_days = []
        complete_days = 0
        cur = first.date()
        end = last.date()
        while cur <= end:
            if cur not in day_map:
                full_missing_days.append(cur.isoformat())
            else:
                cnt, b = day_map[cur]
                if b < 96:
                    partial_days.append({"date": cur.isoformat(), "ticks": cnt, "buckets_15m": b})
                else:
                    complete_days += 1
            cur += timedelta(days=1)

        monthly = db.execute(
            """
            SELECT strftime(traded_at, '%Y-%m') AS month, count(*) AS ticks,
                   count(DISTINCT traded_at::DATE) AS utc_days,
                   min(traded_at) AS first_utc, max(traded_at) AS last_utc
            FROM ticks GROUP BY 1 ORDER BY 1
            """
        ).fetchall()

    return {
        "present": True,
        "file": str(db_path.relative_to(ROOT)),
        "size_mb": round(db_path.stat().st_size / (1024 * 1024), 2),
        "total_ticks": rows,
        "distinct_contracts": contracts,
        "distinct_expiries": expiries[0],
        "expiry_range": [expiries[1].isoformat(), expiries[2].isoformat()],
        "first_trade_utc": first.isoformat() + "Z",
        "last_trade_utc": last.isoformat() + "Z",
        "total_calendar_days_in_span": (end - first.date()).days + 1,
        "days_with_ticks": days,
        "days_with_complete_96_buckets": complete_days,
        "partial_days_count": len(partial_days),
        "full_missing_days_count": len(full_missing_days),
        "full_missing_days": full_missing_days,
        "partial_days_sample": partial_days[:25],
        "archive_buckets_rows": buckets_count,
        "invalid_rows": invalid,
        "monthly": [
            {
                "month": m,
                "ticks": t,
                "utc_days": d,
                "first_utc": f.isoformat(),
                "last_utc": l.isoformat(),
            }
            for m, t, d, f, l in monthly
        ],
    }


def audit_deribit_ticks(db_path: Path):
    if not db_path.is_file():
        return {"present": False}
    with closing(duckdb.connect(str(db_path), read_only=True)) as db:
        rows, unique_ids, instruments, symbols, first, last, days, special, late = db.execute(
            """
            SELECT count(*), count(DISTINCT trade_id), count(DISTINCT instrument), count(DISTINCT symbol),
                   min(traded_at), max(traded_at), count(DISTINCT traded_at::DATE),
                   count_if(special_trade), count_if(past_expiry)
            FROM ticks
            """
        ).fetchone()
        expiries = db.execute("SELECT count(DISTINCT expiry), min(expiry), max(expiry) FROM ticks").fetchone()
        seq_gaps, affected_inst = db.execute(
            """
            WITH seqs AS (
                SELECT max(trade_seq) - min(trade_seq) + 1 - count(DISTINCT trade_seq) AS missing
                FROM ticks GROUP BY instrument
            )
            SELECT coalesce(sum(missing), 0), count_if(missing > 0) FROM seqs
            """
        ).fetchone()
        daily_set = {
            r[0] for r in db.execute("SELECT DISTINCT traded_at::DATE FROM ticks").fetchall()
        }
        missing_days = []
        cur = first.date()
        end = last.date()
        while cur <= end:
            if cur not in daily_set:
                missing_days.append(cur.isoformat())
            cur += timedelta(days=1)

        empty_buckets = db.execute(
            """
            SELECT count(*) FROM generate_series(
                time_bucket(INTERVAL '15 minutes', ?::TIMESTAMP),
                time_bucket(INTERVAL '15 minutes', ?::TIMESTAMP),
                INTERVAL '15 minutes'
            ) AS b(bucket)
            LEFT JOIN archive_buckets AS a USING (bucket)
            WHERE a.bucket IS NULL
            """,
            [first, last],
        ).fetchone()[0]
        monthly = db.execute(
            """
            SELECT strftime(traded_at, '%Y-%m') AS month, count(*) AS ticks,
                   count(DISTINCT traded_at::DATE) AS utc_days,
                   min(traded_at) AS first_utc, max(traded_at) AS last_utc
            FROM ticks GROUP BY 1 ORDER BY 1
            """
        ).fetchall()

    return {
        "present": True,
        "file": str(db_path.relative_to(ROOT)),
        "size_mb": round(db_path.stat().st_size / (1024 * 1024), 2),
        "total_ticks": rows,
        "duplicate_trade_ids": rows - unique_ids,
        "distinct_instruments": instruments,
        "distinct_normalized_symbols": symbols,
        "distinct_expiries": expiries[0],
        "expiry_range": [expiries[1].isoformat(), expiries[2].isoformat()],
        "first_trade_utc": first.isoformat() + "Z",
        "last_trade_utc": last.isoformat() + "Z",
        "total_calendar_days_in_span": (end - first.date()).days + 1,
        "days_with_ticks": days,
        "missing_utc_days_count": len(missing_days),
        "missing_utc_days": missing_days,
        "empty_15m_buckets_utc": empty_buckets,
        "missing_internal_instrument_sequences": int(seq_gaps),
        "instruments_with_sequence_gaps": int(affected_inst),
        "special_trades_flagged": special,
        "past_expiry_trades_flagged": late,
        "monthly": [
            {
                "month": m,
                "ticks": t,
                "utc_days": d,
                "first_utc": f.isoformat(),
                "last_utc": l.isoformat(),
            }
            for m, t, d, f, l in monthly
        ],
    }


def audit_delta_candles(db_path: Path):
    if not db_path.is_file():
        return {"present": False}
    with closing(duckdb.connect(str(db_path), read_only=True)) as db:
        idx_rows, idx_first, idx_last, idx_days = db.execute(
            "SELECT count(*), min(time_utc), max(time_utc), count(DISTINCT time_utc::DATE) FROM index_1m"
        ).fetchone()
        c_rows, c_syms, c_exps, c_first, c_last, trade_rows, mark_rows, pos_vol = db.execute(
            """
            SELECT count(*), count(DISTINCT symbol), count(DISTINCT expiry),
                   min(time_utc), max(time_utc),
                   count_if(candle_type = 'trade'), count_if(candle_type = 'mark'),
                   count_if(candle_type = 'trade' AND volume > 0)
            FROM candles_1m
            """
        ).fetchone()
    return {
        "present": True,
        "file": str(db_path.relative_to(ROOT)),
        "size_mb": round(db_path.stat().st_size / (1024 * 1024), 2),
        "index_1m": {
            "symbol": ".DEXBTUSD",
            "bars": idx_rows,
            "days": idx_days,
            "first_utc": idx_first.isoformat() + "Z" if idx_first else None,
            "last_utc": idx_last.isoformat() + "Z" if idx_last else None,
        },
        "option_candles_1m": {
            "total_bars": c_rows,
            "trade_ohlcv_bars": trade_rows,
            "mark_price_bars": mark_rows,
            "trade_bars_with_volume": pos_vol,
            "distinct_symbols": c_syms,
            "distinct_expiries_covered": c_exps,
            "first_utc": c_first.isoformat() + "Z" if c_first else None,
            "last_utc": c_last.isoformat() + "Z" if c_last else None,
        },
    }


def main():
    delta = audit_delta_ticks(OPTIONS_DATA / "trades.duckdb")
    deribit = audit_deribit_ticks(OPTIONS_DATA / "deribit.duckdb")
    candles = audit_delta_candles(OPTIONS_DATA / "delta_candles_1m.duckdb")

    # Cross-check combined coverage across Delta ticks + Delta 1m candles + Deribit ticks
    combined_summary = {
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "total_real_option_ticks": (delta.get("total_ticks", 0) + deribit.get("total_ticks", 0)),
        "total_1m_bars": candles.get("index_1m", {}).get("bars", 0) + candles.get("option_candles_1m", {}).get("total_bars", 0),
        "delta_ticks": delta,
        "deribit_ticks": deribit,
        "delta_candles_1m": candles,
    }

    report_path = OPTIONS_DATA / "completeness_report.json"
    report_path.write_text(json.dumps(combined_summary, indent=2))
    print(f"Wrote completeness report -> {report_path}")
    print(json.dumps({
        "total_real_option_ticks": combined_summary["total_real_option_ticks"],
        "total_1m_bars": combined_summary["total_1m_bars"],
        "delta_ticks_summary": {k: delta[k] for k in ("size_mb", "total_ticks", "distinct_contracts", "first_trade_utc", "last_trade_utc", "days_with_ticks", "days_with_complete_96_buckets", "full_missing_days_count", "partial_days_count", "invalid_rows") if k in delta},
        "deribit_ticks_summary": {k: deribit[k] for k in ("size_mb", "total_ticks", "duplicate_trade_ids", "distinct_instruments", "first_trade_utc", "last_trade_utc", "days_with_ticks", "missing_utc_days_count", "empty_15m_buckets_utc", "missing_internal_instrument_sequences") if k in deribit},
        "delta_candles_1m": candles,
    }, indent=2))


if __name__ == "__main__":
    main()
