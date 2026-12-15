"""Rank minute-grid entry and exit times using the imported option ticks."""

import argparse
import asyncio
import csv
import gzip
import heapq
import sys
from array import array
from bisect import bisect_right
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
from decimal import Decimal
from operator import itemgetter
from pathlib import Path

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.backtesting.btc_straddle import BTC_PER_LOT, INR_PER_USD
from app.core.exceptions import InsufficientHistory
from app.services import option_ticks
from app.services.tick_preflight import grid_windows, require_tick_coverage
from app.strategies.btc_atm_straddle import (
    DEFAULT_MAX_EXIT_USD,
    EXPIRY,
    IST,
    PremiumThreshold,
    exit_limit_points,
    exit_thresholds,
)

START_DATE = date(2025, 1, 1)
LOT_SIZE = 100
STOP_LOSS = Decimal(500)
TAKE_PROFIT = Decimal(500)
MINUTES = 1440
EXPIRY_MINUTE = EXPIRY.hour * 60 + EXPIRY.minute


def label(offset):
    hour, minute = divmod((EXPIRY_MINUTE + offset) % MINUTES, 60)
    return f"{hour:02d}:{minute:02d}"


def expiry_timestamp(day):
    return int(datetime.combine(day, EXPIRY, IST).timestamp())


def tick_exits(
    opening, ticks, scheduled, stop_loss, take_profit, cap, observed_through
):
    credit = opening[0][1] + opening[1][1]
    if credit <= 0:
        return
    stop_change = stop_loss.premium_change(credit) if isinstance(stop_loss, PremiumThreshold) else stop_loss
    take_change = take_profit.premium_change(credit) if isinstance(take_profit, PremiumThreshold) else take_profit
    stop, target = exit_thresholds(credit, stop_change, take_change, cap)
    timed_quotes = (clock for clock in scheduled if clock <= observed_through)
    for stamp, call, put in option_ticks.paired_quotes(opening, ticks, timed_quotes):
        quote = call + put
        if quote >= stop or quote <= target:
            # stop fills at the observed quote (a gap goes through it); a capped target fills at the target
            fill = target if (cap is not None and quote <= target) else quote
            for clock, offset in scheduled.items():
                if clock >= stamp:
                    yield offset, float(credit - fill)
            return
        if stamp in scheduled:
            yield scheduled[stamp], float(credit - quote)


def replay_expiry(
    store,
    expiry_day,
    last_trade,
    start_date,
    end_date,
    totals,
    counts,
    wins,
    traded_dates,
    entry_offsets,
    exit_offsets,
    stop_loss,
    take_profit,
    max_exit_points,
):
    end = option_ticks.utc_time(expiry_timestamp(expiry_day))
    start = end - timedelta(days=1)
    if start >= last_trade:
        return
    scheduled = {
        start + timedelta(minutes=offset): offset for offset in sorted(exit_offsets)
    }
    last_exit = max(scheduled)
    tick_rows = option_ticks.events(
        store,
        expiry_day,
        start - option_ticks.FRESHNESS - timedelta(microseconds=1),
        min(last_exit, last_trade),
    )
    by_symbol = defaultdict(list)
    for event in tick_rows:
        by_symbol[event[1]].append(event)
    latest = {}
    cursor = 0
    timestamp = itemgetter(0)
    exit_index = {minute: index for index, minute in enumerate(exit_offsets)}
    for entry_index, entry_offset in enumerate(entry_offsets):
        stamp = start + timedelta(minutes=entry_offset)
        entry_day = expiry_day - timedelta(days=EXPIRY_MINUTE + entry_offset < MINUTES)
        if not start_date <= entry_day <= end_date or stamp >= min(
            last_exit, last_trade
        ):
            continue
        while cursor < len(tick_rows) and tick_rows[cursor][0] <= stamp:
            clock, symbol, price = tick_rows[cursor]
            latest[symbol] = (clock, price)
            cursor += 1
        chosen = option_ticks.select_pair(latest, stamp)
        if chosen is None:
            continue
        _, _, opening = chosen
        histories = (by_symbol[symbol] for symbol, _, _ in opening)
        ticks = heapq.merge(
            *(
                history[bisect_right(history, stamp, key=timestamp) :]
                for history in histories
            ),
            key=timestamp,
        )
        exits = {clock: offset for clock, offset in scheduled.items() if clock > stamp}
        row = entry_index * len(exit_offsets)
        for exit_offset, pnl in tick_exits(
            opening, ticks, exits, stop_loss, take_profit, max_exit_points, last_trade
        ):
            traded_dates.add(entry_day)
            key = row + exit_index[exit_offset]
            totals[key] += pnl
            counts[key] += 1
            wins[key] += pnl > 0


def clock_grid(first, last, step):
    first_hour, first_minute = map(int, first.split(":"))
    last_hour, last_minute = map(int, last.split(":"))
    start = first_hour * 60 + first_minute
    end = last_hour * 60 + last_minute
    duration = (end - start) % MINUTES
    return {
        (start + offset - EXPIRY_MINUTE) % MINUTES
        for offset in range(0, duration + 1, step)
    }


def threshold_summary(name, threshold):
    if isinstance(threshold, PremiumThreshold):
        return {name: threshold.model_dump(mode="json")}
    return {f"{name}_points": str(threshold)}


async def run(
    archive,
    start,
    end,
    output,
    *,
    lot_size=LOT_SIZE,
    max_exit_usd=DEFAULT_MAX_EXIT_USD,
    stop_loss=STOP_LOSS,
    take_profit=TAKE_PROFIT,
    step=1,
    entry_from="00:00",
    entry_to="23:59",
    exit_from="00:00",
    exit_to="23:59",
    progress=print,
):
    entry_offsets = sorted(clock_grid(entry_from, entry_to, step))
    exit_offsets = sorted({offset or MINUTES for offset in clock_grid(exit_from, exit_to, step)})
    combinations = sum(
        exit_at > entry for entry in entry_offsets for exit_at in exit_offsets
    )
    if not combinations:
        raise InsufficientHistory(
            "No valid time pairs. Choose an exit after entry and no later than expiry."
        )
    require_tick_coverage(
        grid_windows(start, end, entry_offsets, exit_offsets),
        root=archive,
        progress=progress,
    )
    size = len(entry_offsets) * len(exit_offsets)
    totals, counts, wins = (
        array("d", [0]) * size,
        array("I", [0]) * size,
        array("I", [0]) * size,
    )
    traded_dates = set()
    max_exit_points = exit_limit_points(lot_size, max_exit_usd)
    with closing(option_ticks.connect(archive)) as store:
        last_trade = option_ticks.replay_end(store)
        days = [
            row[0]
            for row in store.execute(
                "SELECT DISTINCT expiry FROM contracts WHERE expiry BETWEEN ? AND ? ORDER BY expiry",
                [start, end + timedelta(days=1)],
            ).fetchall()
        ]
        if not days:
            raise InsufficientHistory(
                "No imported BTC option expiries overlap these dates."
            )
        for number, day in enumerate(days, 1):
            replay_expiry(
                store,
                day,
                last_trade,
                start,
                end,
                totals,
                counts,
                wins,
                traded_dates,
                entry_offsets,
                exit_offsets,
                stop_loss,
                take_profit,
                max_exit_points,
            )
            if number % 5 == 0 or number == len(days):
                progress(f"Replayed {number} of {len(days)} expiry windows")

    tested = len(counts) - counts.count(0)
    if not tested:
        raise InsufficientHistory("No complete trades were found.")
    usd_per_point = float(BTC_PER_LOT * lot_size)
    fx = float(INR_PER_USD)

    def row(key):
        i, j = divmod(key, len(exit_offsets))
        entry_offset, exit_offset = entry_offsets[i], exit_offsets[j]
        usd = totals[key] * usd_per_point
        return (
            label(entry_offset),
            label(exit_offset),
            counts[key],
            wins[key],
            f"{usd:.2f}",
            f"{usd * fx:.2f}",
            f"{usd / counts[key]:.2f}",
        )

    top = heapq.nlargest(
        50, (key for key, count in enumerate(counts) if count), key=lambda key: (round(totals[key], 8), counts[key], -key)
    )
    headers = (
        "entry_ist",
        "scheduled_exit_ist",
        "trades",
        "wins",
        "gross_usd",
        "gross_inr",
        "average_usd",
    )
    with gzip.open(output, "xt", newline="", compresslevel=1) as file:
        writer = csv.writer(file)
        writer.writerow(headers)
        for i, entry in enumerate(entry_offsets):
            for j, exit_at in enumerate(exit_offsets):
                if exit_at <= entry:
                    continue
                key = i * len(exit_offsets) + j
                writer.writerow(
                    row(key)
                    if counts[key]
                    else (label(entry), label(exit_at), 0, 0, "", "", "")
                )
    return {
        "lot_size": lot_size,
        "max_exit_usd": str(max_exit_usd) if max_exit_usd is not None else None,
        **threshold_summary("stop_loss", stop_loss),
        **threshold_summary("take_profit", take_profit),
        "step": step,
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "first_traded_date": min(traded_dates).isoformat(),
        "last_traded_date": max(traded_dates).isoformat(),
        "traded_dates": len(traded_dates),
        "combinations": combinations,
        "combinations_with_trades": tested,
        "top": [dict(zip(headers, row(key), strict=True)) for key in top],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--archive",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "options-data",
    )
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--start", type=date.fromisoformat, default=START_DATE)
    parser.add_argument(
        "--end", type=date.fromisoformat, default=datetime.now(IST).date()
    )
    args = parser.parse_args()
    if args.start > args.end:
        parser.error("start must be on or before end")
    import json

    try:
        report = asyncio.run(
            run(args.archive.resolve(), args.start, args.end, args.output)
        )
    except InsufficientHistory as error:
        parser.exit(1, f"{error}\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
