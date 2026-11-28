"""Import Deribit BTC options and replay the short-straddle strategy in BTC."""

import argparse
import json
import os
import sys
from collections import Counter
from contextlib import closing
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.option_ticks import FRESHNESS, paired_prices, paired_quotes
from app.strategies.btc_atm_straddle import (
    IST,
    PremiumThreshold,
    StraddleRules,
    atm_strike,
    parse_entry_time,
    short_trade_on_quotes,
)

ROOT = Path(__file__).resolve().parents[2]
ARCHIVE = ROOT / "options-data" / "deribit.duckdb"
EXPIRY = time(13, 30)  # 08:00 UTC


def audit_archive(db):
    files = db.execute(
        """
        SELECT source_file, count(*) AS trades, min(traded_at) AS first_trade_utc,
               max(traded_at) AS last_trade_utc, count(DISTINCT traded_at::DATE) AS days
        FROM ticks GROUP BY 1 ORDER BY 1
        """
    )
    names = [column[0] for column in files.description]
    monthly = [dict(zip(names, row)) for row in files.fetchall()]
    rows, instruments, first, last, days, special, late = db.execute(
        """
        SELECT count(*), count(DISTINCT symbol), min(traded_at), max(traded_at),
               count(DISTINCT traded_at::DATE), count_if(special_trade), count_if(past_expiry)
        FROM ticks
        """
    ).fetchone()
    sequence_gaps, affected_instruments = db.execute(
        """
        WITH sequences AS (
            SELECT max(trade_seq) - min(trade_seq) + 1 - count(DISTINCT trade_seq) AS missing
            FROM ticks GROUP BY symbol
        )
        SELECT sum(missing), count_if(missing > 0) FROM sequences
        """
    ).fetchone()
    empty_buckets, empty_regular_buckets = db.execute(
        """
        SELECT list(b.bucket ORDER BY b.bucket) FILTER (WHERE a.bucket IS NULL),
               list(b.bucket ORDER BY b.bucket) FILTER (WHERE coalesce(a.regular_trades, 0) = 0)
        FROM generate_series(time_bucket(INTERVAL '15 minutes', ?::TIMESTAMP),
                             time_bucket(INTERVAL '15 minutes', ?::TIMESTAMP),
                             INTERVAL '15 minutes') AS b(bucket)
        LEFT JOIN archive_buckets AS a USING (bucket)
        """,
        [first, last],
    ).fetchone()
    return {
        "files": len(monthly),
        "trades": rows,
        "instruments": instruments,
        "first_trade_utc": first,
        "last_trade_utc": last,
        "days_with_trades": days,
        "missing_utc_days_between_endpoints": (last.date() - first.date()).days
        + 1
        - days,
        "empty_15_minute_buckets_utc": empty_buckets or [],
        "empty_regular_15_minute_buckets_utc": empty_regular_buckets or [],
        "missing_internal_instrument_sequences": sequence_gaps,
        "instruments_with_internal_sequence_gaps": affected_instruments,
        "block_or_combo_trades_excluded_from_replay": special,
        "at_or_after_expiry_trades_excluded_from_replay": late,
        "monthly": monthly,
    }


def import_archive(source, archive):
    files = sorted(str(path) for path in source.rglob("btc_options_????-??.csv"))
    if not files:
        raise ValueError(f"No monthly BTC option CSVs under {source}")
    archive.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix="deribit-import-", dir=archive.parent) as directory:
        staged = Path(directory) / archive.name
        with closing(
            duckdb.connect(str(staged), config={"memory_limit": "2GB", "threads": 4})
        ) as db:
            db.execute(
                """
                CREATE TABLE ticks AS
                WITH parsed AS (
                    SELECT try_strptime(split_part(instrument_name, '-', 2), '%d%b%y')::DATE AS expiry,
                           instrument_name AS instrument,
                           split_part(instrument_name, '-', 4) || '-BTC-' ||
                               split_part(instrument_name, '-', 3) || '-' ||
                               strftime(expiry, '%d%m%y') AS symbol,
                           epoch_ms(timestamp) AS traded_at, trade_id, trade_seq, price,
                           index_price, amount, direction,
                           block_trade_id IS NOT NULL OR block_rfq_id IS NOT NULL OR
                               combo_trade_id IS NOT NULL OR combo_id IS NOT NULL AS special_trade,
                           regexp_extract(filename, '[^/]+$') AS source_file
                    FROM read_csv(?, header = true, filename = true, types = {
                        'timestamp': 'BIGINT', 'trade_id': 'BIGINT', 'trade_seq': 'BIGINT',
                        'price': 'DECIMAL(18,8)', 'index_price': 'DECIMAL(18,8)',
                        'amount': 'DECIMAL(18,8)'})
                )
                SELECT *, traded_at >= expiry + INTERVAL '8 hours' AS past_expiry
                FROM parsed ORDER BY expiry, symbol, traded_at, trade_id
                """,
                [files],
            )
            rows, unique_ids, invalid = db.execute(
                """
                SELECT count(*), count(DISTINCT trade_id), count_if(
                    expiry IS NULL OR traded_at IS NULL OR
                    instrument IS NULL OR NOT regexp_full_match(
                        instrument, 'BTC-[0-9]{1,2}[A-Z]{3}[0-9]{2}-[0-9]+([.][0-9]+)?-[CP]') OR
                    trade_seq IS NULL OR price IS NULL OR price <= 0 OR
                    index_price IS NULL OR index_price <= 0 OR amount IS NULL OR amount <= 0 OR
                    direction IS NULL OR direction NOT IN ('buy', 'sell') OR
                    strftime(traded_at, '%Y-%m') <> substr(source_file, 13, 7))
                FROM ticks
                """
            ).fetchone()
            if not rows or invalid or rows != unique_ids:
                raise ValueError(
                    f"Archive failed validation ({rows:,} rows, {invalid or 0:,} invalid, "
                    f"{rows - unique_ids:,} non-unique or missing trade IDs)"
                )
            db.execute(
                """
                CREATE TABLE archive_buckets AS
                SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket,
                       count_if(NOT special_trade AND NOT past_expiry) AS regular_trades
                FROM ticks GROUP BY 1 ORDER BY 1
                """
            )
            report = audit_archive(db)
            db.execute("CHECKPOINT")
        os.replace(staged, archive)
    return report


def continuous_events(opening, events):
    last = {symbol: stamp for symbol, _, stamp in opening}
    for stamp, symbol, price in events:
        if stamp - min(last.values()) > FRESHNESS:
            return
        last[symbol] = stamp
        yield stamp, symbol, price


def replay_session(db, expiry, entry, end, rules):
    recent = db.execute(
        """
        SELECT symbol, instrument, traded_at, price, index_price
        FROM ticks WHERE expiry = ? AND traded_at BETWEEN ? AND ?
            AND NOT special_trade AND NOT past_expiry
        QUALIFY row_number() OVER (PARTITION BY symbol ORDER BY traded_at DESC, trade_id DESC) = 1
        ORDER BY traded_at DESC, trade_id DESC
        """,
        [expiry, entry - FRESHNESS, entry],
    ).fetchall()
    if not recent:
        return None, "no_recent_expiry_trades"
    spot = recent[0][4]
    latest = {symbol: (stamp, price) for symbol, _, stamp, price, _ in recent}
    strikes = {Decimal(symbol.split("-")[2]) for symbol in latest}
    strike = atm_strike(strikes, spot)
    opening = paired_prices(latest, entry).get(strike)
    if opening is None:
        return None, "no_fresh_atm_pair"
    symbols = [symbol for symbol, _, _ in opening]
    events = db.execute(
        """
        SELECT traded_at, symbol, price FROM ticks
        WHERE expiry = ? AND symbol IN (?, ?) AND traded_at > ? AND traded_at <= ?
            AND NOT special_trade AND NOT past_expiry
        ORDER BY traded_at, trade_id
        """,
        [expiry, *symbols, entry, end],
    ).fetchall()
    quotes = (
        (stamp.replace(tzinfo=UTC).timestamp(), call, put)
        for stamp, call, put in paired_quotes(
            opening, continuous_events(opening, events), (end,)
        )
    )
    trade = short_trade_on_quotes(
        opening[0][1], opening[1][1], end.replace(tzinfo=UTC).timestamp(), quotes, rules
    )
    if trade is None:
        return None, "stale_leg_before_exit"
    names = {symbol: instrument for symbol, instrument, *_ in recent}
    return {
        "date": entry.date().isoformat(),
        "entry_ist": local_time(entry),
        "exit_ist": datetime.fromtimestamp(trade.exit_at, IST).isoformat(),
        "expiry": expiry.isoformat(),
        "btc_index_usd_at_entry": spot,
        "strike_usd": strike,
        "call": names[symbols[0]],
        "put": names[symbols[1]],
        "call_entry_print_ist": local_time(opening[0][2]),
        "put_entry_print_ist": local_time(opening[1][2]),
        "call_entry_btc": trade.call_entry,
        "put_entry_btc": trade.put_entry,
        "call_exit_btc": trade.call_exit,
        "put_exit_btc": trade.put_exit,
        "gross_pnl_btc": trade.pnl_points,
        "exit_reason": trade.reason,
    }, None


def local_time(stamp):
    return stamp.replace(tzinfo=UTC).astimezone(IST).isoformat()


def replay(db, start, end, entry_time, exit_time, stop_loss, take_profit):
    if end < start:
        raise ValueError("End date must be on or after start date")
    if not time(5, 30) <= entry_time < exit_time < EXPIRY:
        raise ValueError(
            "Use same-day IST times from 05:30 through 13:29, with exit after entry"
        )
    rules = StraddleRules(
        stop_loss=PremiumThreshold(value=stop_loss),
        take_profit=PremiumThreshold(value=take_profit),
    )
    coverage = dict(
        db.execute("SELECT bucket, regular_trades FROM archive_buckets").fetchall()
    )
    first_print, last_print = db.execute(
        "SELECT min(traded_at), max(traded_at) FROM ticks WHERE NOT special_trade AND NOT past_expiry"
    ).fetchone()
    trades = []
    skipped = []
    for offset in range((end - start).days + 1):
        expiry = start + timedelta(days=offset)
        entry, close = (
            datetime.combine(expiry, clock, IST).astimezone(UTC).replace(tzinfo=None)
            for clock in (entry_time, exit_time)
        )
        warmup = entry - FRESHNESS
        bucket = warmup.replace(minute=warmup.minute // 15 * 15)
        needed = range((close - bucket - timedelta(microseconds=1)) // FRESHNESS + 1)
        if (
            warmup < first_print
            or close > last_print
            or any(not coverage.get(bucket + i * FRESHNESS) for i in needed)
        ):
            skipped.append(
                {"date": expiry.isoformat(), "reason": "archive_coverage_gap"}
            )
            continue
        trade, reason = replay_session(db, expiry, entry, close, rules)
        if trade is None:
            skipped.append({"date": expiry.isoformat(), "reason": reason})
        else:
            trades.append(trade)
    pnl = [trade["gross_pnl_btc"] for trade in trades]
    return {
        "venue": "Deribit inverse BTC options",
        "start_date_ist": start,
        "end_date_ist": end,
        "entry_time_ist": entry_time,
        "scheduled_exit_ist": exit_time,
        "stop_loss_percent": stop_loss,
        "take_profit_percent": take_profit,
        "contracts_per_leg": 1,
        "pricing": "Last regular trade per leg, maximum age 15 minutes. Gross BTC before costs.",
        "requested_sessions": len(trades) + len(skipped),
        "completed_sessions": len(trades),
        "skipped_by_reason": dict(Counter(item["reason"] for item in skipped)),
        "exit_reasons": dict(Counter(item["exit_reason"] for item in trades)),
        "winning_sessions": sum(value > 0 for value in pnl),
        "losing_sessions": sum(value < 0 for value in pnl),
        "gross_pnl_btc": sum(pnl, Decimal(0)),
        "skipped_sessions": skipped,
        "trades": trades,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    load = commands.add_parser(
        "import", help="Validate the CSVs, build the archive and report coverage"
    )
    load.add_argument("--source", type=Path, default=ROOT / "btc_options_trades_csv")
    run = commands.add_parser("run", help="Replay same-day expiry sessions")
    run.add_argument("--start", type=date.fromisoformat, required=True)
    run.add_argument("--end", type=date.fromisoformat, required=True)
    run.add_argument("--entry", type=parse_entry_time, default=time(10))
    run.add_argument("--exit", type=parse_entry_time, default=time(13))
    run.add_argument("--stop-loss", type=Decimal, default=Decimal(50))
    run.add_argument("--take-profit", type=Decimal, default=Decimal(50))
    for command in (load, run):
        command.add_argument("--archive", type=Path, default=ARCHIVE)
    args = parser.parse_args()
    try:
        if args.command == "import":
            result = import_archive(args.source, args.archive)
        else:
            if not args.archive.is_file():
                raise ValueError(
                    f"Import the Deribit CSVs first. Archive missing at {args.archive}"
                )
            with closing(
                duckdb.connect(str(args.archive), read_only=True, config={"threads": 2})
            ) as db:
                result = replay(
                    db,
                    args.start,
                    args.end,
                    args.entry,
                    args.exit,
                    args.stop_loss,
                    args.take_profit,
                )
    except (OSError, ValueError, duckdb.Error) as error:
        parser.exit(1, f"Error: {error}\n")
    print(json.dumps(result, default=str, indent=2))


if __name__ == "__main__":
    main()
