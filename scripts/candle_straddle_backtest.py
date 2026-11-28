"""Hybrid BTC ATM short-straddle backtest using Delta ticks with 1m mark/trade candle fallback for gap dates."""

import argparse
import asyncio
import json
import sys
from contextlib import closing
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.backtesting.btc_straddle import INR_PER_USD, replay_sessions
from app.core.exceptions import InsufficientHistory
from app.services.tick_preflight import straddle_session_coverage, timed_windows
from app.strategies.btc_atm_straddle import (
    BTC_PER_LOT,
    EXPIRY,
    IST,
    StraddleRules,
    atm_strike,
    exit_limit_points,
    parse_entry_time,
    short_trade,
)


def replay_from_candles(candle_db: Path, day: date, clock, rules: StraddleRules):
    """Replay one session using 1m .DEXBTUSD spot and 1m option candles (preferring trade OHLCV, fallback mark)."""
    expiry_day = day + timedelta(days=clock >= EXPIRY)
    entry_dt = datetime.combine(day, clock, IST)
    exit_dt = rules.exit_on(day) if rules.exit_time else datetime.combine(expiry_day, EXPIRY, IST)
    entry_s = int(entry_dt.timestamp())
    exit_s = int(exit_dt.timestamp())
    entry_utc = datetime.fromtimestamp(entry_s, UTC).replace(tzinfo=None)
    exit_utc = datetime.fromtimestamp(exit_s, UTC).replace(tzinfo=None)

    with closing(duckdb.connect(str(candle_db), read_only=True)) as db:
        idx_row = db.execute(
            "SELECT close FROM index_1m WHERE time_utc <= ? ORDER BY time_utc DESC LIMIT 1",
            [entry_utc],
        ).fetchone()
        if not idx_row:
            return None
        spot = Decimal(str(idx_row[0]))
        strikes = [
            Decimal(str(r[0]))
            for r in db.execute(
                "SELECT DISTINCT strike FROM candles_1m WHERE expiry = ?", [expiry_day]
            ).fetchall()
        ]
        strike = atm_strike(strikes, spot)
        if strike is None:
            return None

        # Prefer 'mark' for continuous 1-minute coverage (every minute exists), or 'trade' if continuous
        for ctype in ("trade", "mark"):
            rows = db.execute(
                """
                SELECT side, epoch(time_utc)::BIGINT AS ts, open, close
                FROM candles_1m
                WHERE expiry = ? AND strike = ? AND candle_type = ?
                  AND time_utc >= ? AND time_utc < ?
                ORDER BY ts
                """,
                [expiry_day, float(strike), ctype, entry_utc, exit_utc],
            ).fetchall()
            calls = {ts: (Decimal(str(o)), Decimal(str(c))) for s, ts, o, c in rows if s == "C"}
            puts = {ts: (Decimal(str(o)), Decimal(str(c))) for s, ts, o, c in rows if s == "P"}
            trade = short_trade(entry_s, exit_s, calls, puts, rules)
            if trade is not None:
                exp_str = expiry_day.strftime("%d%m%y")
                strike_lbl = format(strike.normalize(), "f")
                return {
                    "date": day.isoformat(),
                    "source": f"delta_1m_{ctype}",
                    "strike": strike_lbl,
                    "spot_at_entry": str(spot),
                    "call_symbol": f"C-BTC-{strike_lbl}-{exp_str}",
                    "put_symbol": f"P-BTC-{strike_lbl}-{exp_str}",
                    "exit_reason": trade.reason,
                    "entry_premium_usd": str(trade.entry_premium),
                    "exit_premium_usd": str(trade.exit_premium),
                    "pnl_points": str(trade.pnl_points),
                }
    return None


async def hybrid_backtest(
    start: date,
    end: date,
    clock,
    rules: StraddleRules,
    lot_size: int = 100,
    archive_root: Path = ROOT / "options-data",
):
    windows = list(timed_windows(start, end, rules.model_copy(update={"entry_time": clock})))
    try:
        excluded, _ = straddle_session_coverage(windows, root=archive_root)
    except (FileNotFoundError, InsufficientHistory, duckdb.Error, OSError):
        excluded = {
            start + timedelta(days=i) for i in range((end - start).days + 1)
        }

    results = {}
    tick_days = 0
    candle_days = 0
    if len(excluded) < (end - start).days + 1:
        async for entry, _, trade in replay_sessions(
            start, end, clock, rules, archive_root=archive_root, excluded_dates=excluded
        ):
            if trade is not None:
                d = entry.date().isoformat()
                p = trade.premium_trade
                results[d] = {
                    "date": d,
                    "source": "delta_ticks",
                    "strike": format(Decimal(trade.strike).normalize(), "f"),
                    "spot_at_entry": str(trade.spot),
                    "call_symbol": trade.call_symbol,
                    "put_symbol": trade.put_symbol,
                    "exit_reason": p.reason,
                    "entry_premium_usd": str(p.entry_premium),
                    "exit_premium_usd": str(p.exit_premium),
                    "pnl_points": str(p.pnl_points),
                }
                tick_days += 1

    candle_db = archive_root / "delta_candles_1m.duckdb"
    if candle_db.is_file():
        for i in range((end - start).days + 1):
            day = start + timedelta(days=i)
            key = day.isoformat()
            if key in results:
                continue
            row = replay_from_candles(candle_db, day, clock, rules)
            if row is not None:
                results[key] = row
                candle_days += 1

    ordered = [results[k] for k in sorted(results)]
    total_pts = sum(Decimal(r["pnl_points"]) for r in ordered)
    usd_pnl = total_pts * lot_size * BTC_PER_LOT
    return {
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "entry_time_ist": clock.isoformat(timespec="minutes"),
        "lot_size": lot_size,
        "requested_sessions": (end - start).days + 1,
        "completed_sessions": len(ordered),
        "completed_from_ticks": tick_days,
        "completed_from_1m_candles": candle_days,
        "gross_pnl_usd": str(usd_pnl.quantize(Decimal("0.01"))),
        "gross_pnl_inr": str((usd_pnl * INR_PER_USD).quantize(Decimal("0.01"))),
        "sample_trades": ordered[:5] + ordered[-5:] if len(ordered) > 10 else ordered,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--start", type=date.fromisoformat, required=True)
    parser.add_argument("--end", type=date.fromisoformat, required=True)
    parser.add_argument("--entry", type=parse_entry_time, default="21:30")
    parser.add_argument("--lot-size", type=int, default=100)
    parser.add_argument("--max-exit-usd", type=Decimal, default=Decimal(25))
    parser.add_argument("--stop-loss", type=Decimal, default=Decimal(500))
    parser.add_argument("--take-profit", type=Decimal, default=Decimal(500))
    args = parser.parse_args()

    rules = StraddleRules(
        entry_time=args.entry,
        max_exit_points=exit_limit_points(args.lot_size, args.max_exit_usd),
        stop_loss={"unit": "points", "value": args.stop_loss},
        take_profit={"unit": "points", "value": args.take_profit},
    )
    report = asyncio.run(hybrid_backtest(args.start, args.end, args.entry, rules, args.lot_size))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
