"""Rank every valid one-minute BTC straddle entry/exit pair on the available archive."""

import argparse
import asyncio
import csv
import gzip
import heapq
import os
import sqlite3
import sys
from array import array
from collections import defaultdict
from contextlib import closing
from datetime import date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

import httpx

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.backtesting.btc_straddle import BTC_PER_LOT, INR_PER_USD
from app.core.exceptions import InsufficientHistory
from app.services.option_archive_services import option_marks
from app.strategies.btc_atm_straddle import (
    DEFAULT_MAX_EXIT_USD,
    EXPIRY,
    IST,
    SPOT_SYMBOL,
    atm_strike,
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


def index_archive(archive):
    by_expiry = defaultdict(lambda: defaultdict(lambda: {"C": [], "P": []}))
    with closing(
        sqlite3.connect(f"{(archive / 'coverage.sqlite').as_uri()}?mode=ro", uri=True)
    ) as db:
        for symbol, start, stop, file in db.execute(
            "select symbol, start, stop, file from windows where rows > 0 order by start"
        ):
            side, asset, strike, code = symbol.split("-")
            if asset == "BTC":
                by_expiry[code][Decimal(strike)][side].append((start, stop, file))
    return by_expiry


async def spot_opens(client, start, end, semaphore):
    async with semaphore:
        for attempt in range(5):
            try:
                response = await client.get(
                    "history/candles",
                    params={
                        "symbol": SPOT_SYMBOL,
                        "resolution": "1m",
                        "start": start,
                        "end": end - 1,
                    },
                )
                response.raise_for_status()
                return {
                    int(bar["time"]): Decimal(str(bar["open"]))
                    for bar in response.json()["result"]
                }
            except (httpx.HTTPError, ValueError, KeyError):
                if attempt == 4:
                    raise
                await asyncio.sleep(2**attempt)


def completed_exits(
    credit,
    closes,
    first,
    stop_loss=STOP_LOSS,
    take_profit=TAKE_PROFIT,
    max_exit_points=None,
):
    """Emit the P&L for each scheduled exit, carrying forward any SL/TP fill."""
    stop, target = exit_thresholds(credit, stop_loss, take_profit, max_exit_points)
    for offset in range(first, MINUTES):
        mark = closes[offset]
        if mark is None:
            return
        triggered = mark >= stop or mark <= target
        fill = (
            (stop if mark >= stop else target)
            if triggered and max_exit_points is not None
            else mark
        )
        pnl = float(credit - fill)
        yield offset + 1, pnl
        if triggered:
            for exit_offset in range(offset + 2, MINUTES + 1):
                yield exit_offset, pnl
            return


def expiry_timestamp(day):
    return int(datetime.combine(day, EXPIRY, IST).timestamp())


def replay_expiry(
    expiry_day,
    strikes,
    spots,
    archive,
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
    end = expiry_timestamp(expiry_day)
    start = end - MINUTES * 60
    available = {}
    for strike, sides in sorted(strikes.items()):
        calls, puts = (
            [(a, b, name) for a, b, name in sides[side] if a < end and b > start]
            for side in ("C", "P")
        )
        if calls and puts:
            available[strike] = calls, puts
    loaded = {}
    for entry_offset in entry_offsets:
        stamp = start + entry_offset * 60
        entry_day = expiry_day - timedelta(days=EXPIRY_MINUTE + entry_offset < MINUTES)
        spot = spots.get(stamp)
        if (
            not start_date <= entry_day <= end_date
            or spot is None
            or not spot.is_finite()
            or spot <= 0
        ):
            continue

        strike = atm_strike(
            (
                strike
                for strike, sides in available.items()
                if all(any(a <= stamp < b for a, b, _ in windows) for windows in sides)
            ),
            spot,
        )
        if strike is None:
            continue
        if strike not in loaded:
            call, put = (
                option_marks([name for _, _, name in windows], start, end, root=archive)
                for windows in available[strike]
            )
            closes = [None] * MINUTES
            for ts in call.keys() & put.keys():
                closes[(ts - start) // 60] = call[ts][1] + put[ts][1]
            loaded[strike] = call, put, closes
        call, put, closes = loaded[strike]
        if stamp not in call or stamp not in put:
            continue
        credit = call[stamp][0] + put[stamp][0]
        if credit <= 0:
            continue
        if closes[entry_offset] is not None:
            traded_dates.add(entry_day)
        row = entry_offset * (MINUTES + 1)
        for exit_offset, pnl in completed_exits(
            credit, closes, entry_offset, stop_loss, take_profit, max_exit_points
        ):
            if exit_offset not in exit_offsets:
                continue
            key = row + exit_offset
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
    base_url=None,
    progress=print,
):
    entry_offsets = sorted(clock_grid(entry_from, entry_to, step))
    exit_offsets = {
        offset or MINUTES for offset in clock_grid(exit_from, exit_to, step)
    }
    combinations = sum(
        exit_at > entry for entry in entry_offsets for exit_at in exit_offsets
    )
    if not combinations:
        raise InsufficientHistory(
            "No valid time pairs. Choose an exit after entry and no later than expiry."
        )
    index = index_archive(archive)
    now = datetime.now(IST)
    days = []
    for offset in range((end - start).days + 2):
        day = start + timedelta(days=offset)
        close = expiry_timestamp(day)
        open_at = close - MINUTES * 60
        strikes = index.get(day.strftime("%d%m%y"), {})
        if open_at < now.timestamp() and any(
            first < close and last > open_at
            for sides in strikes.values()
            for windows in sides.values()
            for first, last, _ in windows
        ):
            days.append(day)
    if not days:
        raise InsufficientHistory(
            "No indexed expiries overlap the requested entry dates."
        )
    progress(f"Indexed {len(days)} expiry windows")
    size = MINUTES * (MINUTES + 1)
    totals, counts, wins = (
        array("d", [0]) * size,
        array("I", [0]) * size,
        array("I", [0]) * size,
    )
    traded_dates = set()
    max_exit_points = exit_limit_points(lot_size, max_exit_usd)
    semaphore = asyncio.Semaphore(6)
    base = base_url or os.environ.get("DELTA_URL", "https://api.india.delta.exchange")
    async with httpx.AsyncClient(
        base_url=base.rstrip("/") + "/v2/", timeout=20
    ) as client:
        pending = []
        for day in days:
            close = expiry_timestamp(day)
            pending.append(
                asyncio.create_task(spot_opens(client, close - 86400, close, semaphore))
            )
        for number, (day, task) in enumerate(zip(days, pending), 1):
            spots = await task
            replay_expiry(
                day,
                index[day.strftime("%d%m%y")],
                spots,
                archive,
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

    tested = [key for key, count in enumerate(counts) if count]
    if not tested:
        raise InsufficientHistory("No complete trades were found.")
    usd_per_point = float(BTC_PER_LOT * lot_size)
    fx = float(INR_PER_USD)

    def row(key):
        entry_offset, exit_offset = divmod(key, MINUTES + 1)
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
        50, tested, key=lambda key: (round(totals[key], 8), counts[key], -key)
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
    sorted_exits = sorted(exit_offsets)
    with gzip.open(output, "xt", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(headers)
        for entry in entry_offsets:
            for exit_at in sorted_exits:
                if exit_at <= entry:
                    continue
                key = entry * (MINUTES + 1) + exit_at
                writer.writerow(
                    row(key)
                    if counts[key]
                    else (label(entry), label(exit_at), 0, 0, "", "", "")
                )
    return {
        "lot_size": lot_size,
        "max_exit_usd": str(max_exit_usd) if max_exit_usd is not None else None,
        "stop_loss_points": str(stop_loss),
        "take_profit_points": str(take_profit),
        "step": step,
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "first_traded_date": min(traded_dates).isoformat(),
        "last_traded_date": max(traded_dates).isoformat(),
        "traded_dates": len(traded_dates),
        "combinations": combinations,
        "combinations_with_trades": len(tested),
        "top": [dict(zip(headers, row(key), strict=True)) for key in top],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--archive",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "btc-options-1m",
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
