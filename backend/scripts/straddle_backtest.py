"""Replay BTC ATM short straddles over an inclusive range of IST entry dates."""

import asyncio
import json
import sys
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.backtesting.btc_straddle import replay_sessions
from app.core.exceptions import InsufficientHistory
from app.services.tick_preflight import require_tick_coverage, timed_windows
from app.strategies.btc_atm_straddle import (
    BTC_PER_LOT,
    IST,
    StraddleRules,
    exit_limit_points,
    parse_entry_time,
)

# Edit these values before running the script.
START_DATE = "2026-11-16"
END_DATE = "2026-11-17"
ENTRY_TIME = "10:am"  # IST. Evening entries use the next day's expiry.
MAX_EXIT_USD = Decimal(25)  # Simulated cap per combined position.
QUANTITY = 100  # Per leg.
STOP_LOSS_POINTS = 500  # Combined CE + PE premium rise.
TAKE_PROFIT_POINTS = 500  # Combined CE + PE premium fall.


def trade_report(trade, entry, expiry):
    premium = trade.premium_trade
    return {
        "entry_ist": entry.isoformat(timespec="minutes"),
        "expiry_ist": expiry.isoformat(timespec="minutes"),
        "exit_ist": datetime.fromtimestamp(premium.exit_at, IST).isoformat(
            timespec="auto"
        ),
        "exit_reason": premium.reason,
        "btc_spot": str(trade.spot),
        "atm_strike": str(trade.strike),
        "short_ce": trade.call_symbol,
        "short_pe": trade.put_symbol,
        **trade.leg_fills(entry),
        "combined_entry_premium": str(premium.entry_premium),
        "combined_exit_premium": str(premium.exit_premium),
        "pnl_points_per_pair": str(premium.pnl_points),
        "gross_pnl_usd": str(premium.pnl_points * QUANTITY * BTC_PER_LOT),
        "gross_pnl_points_times_quantity": str(premium.pnl_points * QUANTITY),
    }


async def replay(start, end, clock, archive, rules):
    require_tick_coverage(
        timed_windows(start, end, rules.model_copy(update={"entry_time": clock})), root=archive
    )
    trades = []
    skipped = []
    total_pnl = Decimal(0)
    async for entry, expiry, trade in replay_sessions(
        start, end, clock, rules, archive_root=archive
    ):
        if trade is None:
            skipped.append(entry.date().isoformat())
            continue
        trades.append(trade_report(trade, entry, expiry))
        total_pnl += trade.premium_trade.pnl_points * QUANTITY

    return {
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "entry_time_ist": clock.isoformat(timespec="minutes"),
        "quantity_per_leg": QUANTITY,
        "stop_loss_points": str(rules.stop_loss.value),
        "take_profit_points": str(rules.take_profit.value),
        "traded_sessions": len(trades),
        "skipped_dates_without_complete_data": skipped,
        "total_gross_pnl_points_times_quantity": str(total_pnl),
        "trades": trades,
    }


def main():
    backend_dir = Path(__file__).resolve().parents[1]
    archive = backend_dir / "options-data"
    if not archive.is_dir():
        archive = backend_dir.parent / "options-data"

    try:
        start = date.fromisoformat(START_DATE)
        end = date.fromisoformat(END_DATE)
        if end < start:
            raise ValueError("END_DATE must be on or after START_DATE")
        if type(QUANTITY) is not int or QUANTITY < 1:
            raise ValueError("QUANTITY must be a positive whole number")
        clock = parse_entry_time(ENTRY_TIME)
        rules = StraddleRules(
            max_exit_points=exit_limit_points(QUANTITY, MAX_EXIT_USD),
            stop_loss={"unit": "points", "value": STOP_LOSS_POINTS},
            take_profit={"unit": "points", "value": TAKE_PROFIT_POINTS},
        )
        report = asyncio.run(replay(start, end, clock, archive, rules))
    except InsufficientHistory as error:
        sys.exit(f"Error: {error}")
    except (OSError, ValueError) as error:
        sys.exit(f"Error: {error}")
    print(json.dumps(report, indent=2))
    if not report["traded_sessions"]:
        sys.exit("No complete ATM straddle replays in the configured date range.")


if __name__ == "__main__":
    main()
