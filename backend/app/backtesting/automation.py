from bisect import bisect_left, bisect_right
from collections import defaultdict
from contextlib import closing
from dataclasses import asdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from gzip import open as gzip_open
from heapq import nlargest
from itertools import islice, product
from json import dump, dumps
from operator import itemgetter
from pathlib import Path
from statistics import median

from app.backtesting.btc_straddle import INR_PER_USD
from app.core.exceptions import InsufficientHistory
from app.schemas.backtest_schemas import CombinedExitThreshold
from app.services import option_ticks
from app.strategies.btc_atm_straddle import (
    BTC_PER_LOT,
    IST,
    StraddleRules,
    atm_strike,
    straddle_cost_points,
    trades_at_exits,
)
from scripts.sweep_straddle import (
    EXPIRY_MINUTE,
    MINUTES,
    clock_grid,
    expiry_timestamp,
    label,
)

EXPORT_ROOT = Path("backtest-exports").resolve()
WEEKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
ZERO = Decimal(0)
CENTS = Decimal("0.01")


def local_date(stamp):
    return stamp.replace(tzinfo=UTC).astimezone(IST).date()


def clock_at(first, offset):
    return first + timedelta(minutes=offset)


def epoch(stamp):
    return stamp.replace(tzinfo=UTC).timestamp()


def clock_grid_for(request):
    def offsets(first, last, step, single):
        hour, minute = map(int, first.split(":"))
        start = (hour * 60 + minute - EXPIRY_MINUTE) % MINUTES
        if first == last and not single:
            return [(start + minute) % MINUTES for minute in range(0, MINUTES, step)]
        return sorted(
            clock_grid(first, last, step), key=lambda offset: (offset - start) % MINUTES
        )

    entries = offsets(
        request.entry_from, request.entry_to, request.step, request.entry_single_time
    )
    exits = sorted(
        {
            i or MINUTES
            for i in offsets(
                request.exit_from,
                request.exit_to,
                request.exit_step,
                request.exit_single_time,
            )
        }
    )
    # In an entry-to-exit window sweep (e.g. 09:00 -> 17:30), exclude the exit clock
    # itself from entries so it doesn't schedule an unintended 24h next-day hold.
    if (
        getattr(request, "exit_single_time", False)
        and len(exits) == 1
        and request.entry_to == request.exit_from
        and request.entry_from != request.entry_to
    ):
        excl = exits[0] % MINUTES
        entries = [e for e in entries if e != excl]
    return entries, exits


def automation_plan(request):
    entries, exits = clock_grid_for(request)
    time_pairs = sum(len(exits) - bisect_right(exits, entry) for entry in entries)
    periods = len(getattr(request, "date_ranges", None) or ()) or getattr(request, "periods_count", 1)
    plan = {
        "entry_slots": len(entries),
        "exit_slots": len(exits),
        "time_pairs": time_pairs,
        "configurations": time_pairs
        * len(request.stop_values)
        * len(request.take_values)
        * len(request.weekday_groups)
        * periods,
    }
    if periods > 1:
        plan["periods"] = periods
    return plan


def automation_dates():
    with closing(option_ticks.connect()) as store:
        first, last = option_ticks.coverage(store)
    return {
        "start_date": local_date(first).isoformat(),
        "end_date": datetime.now(IST).date().isoformat(),
        "data_end_utc": last.isoformat(timespec="seconds") + "Z",
    }


def trading_days(start, end, weekdays):
    weeks, remainder = divmod((end - start).days + 1, 7)
    return weeks * len(weekdays) + sum(
        (start.weekday() + i) % 7 in weekdays for i in range(remainder)
    )


def _clock_for_offset(offset):
    hour, minute = divmod((EXPIRY_MINUTE + offset) % MINUTES, 60)
    return hour, minute


def _deribit_entry_stamp(expiry, offset):
    hour, minute = _clock_for_offset(offset)
    clock_min = hour * 60 + minute
    deribit_exp_min = (
        option_ticks.DERIBIT_EXPIRY.hour * 60 + option_ticks.DERIBIT_EXPIRY.minute
    )
    entry_day = expiry - timedelta(days=1) if clock_min >= deribit_exp_min else expiry
    stamp_ist = datetime.combine(
        entry_day, datetime.min.time().replace(hour=hour, minute=minute), IST
    )
    return option_ticks.utc_time(stamp_ist.timestamp()), entry_day


def _deribit_exit_stamp(entry_day, entry_offset, exit_offset, expiry_utc):
    eh, em = _clock_for_offset(entry_offset)
    xh, xm = _clock_for_offset(exit_offset)
    if exit_offset == MINUTES:
        return expiry_utc
    next_day = (xh, xm) <= (eh, em)
    exit_ist = datetime.combine(
        entry_day + timedelta(days=next_day),
        datetime.min.time().replace(hour=xh, minute=xm),
        IST,
    )
    return min(option_ticks.utc_time(exit_ist.timestamp()), expiry_utc)


def session_outcomes(store, expiry, observed_through, request, exits, specs, *, has_candles=False, has_deribit=False, min_start=None, max_end=None):
    is_deribit = has_deribit and expiry < option_ticks.DERIBIT_CUTOFF_EXPIRY
    if is_deribit:
        end = option_ticks.utc_time(
            datetime.combine(expiry, option_ticks.DERIBIT_EXPIRY, IST).timestamp()
        )
        start = end - timedelta(days=1)
        calendars = {entry: _deribit_entry_stamp(expiry, entry) for entry, _, _, _ in specs}
    else:
        end = option_ticks.utc_time(expiry_timestamp(expiry))
        start = end - timedelta(days=1)
        calendars = {
            entry: (
                clock_at(start, entry),
                expiry - timedelta(days=EXPIRY_MINUTE + entry < MINUTES),
            )
            for entry, _, _, _ in specs
        }
    range_start = min_start if min_start is not None else request.start_date
    range_end = max_end if max_end is not None else request.end_date
    if not any(
        range_start <= day <= range_end and stamp < observed_through
        for stamp, day in calendars.values()
    ):
        return
    if is_deribit:
        last = min(end, observed_through)
    else:
        last = min(clock_at(start, exits[-1]), observed_through)
    warm = option_ticks.DERIBIT_FRESHNESS if is_deribit else option_ticks.FRESHNESS
    first = min(stamp for stamp, _ in calendars.values()) - warm
    ticks = option_ticks.events(store, expiry, first - timedelta(microseconds=1), last)
    histories = defaultdict(list)
    for tick in ticks:
        histories[tick[1]].append(tick)

    index_bars = []
    candle_rows = []
    candle_open_by_time = defaultdict(dict)
    candle_close_histories = defaultdict(list)
    covered_buckets = None
    if is_deribit:
        index_bars = store.execute(
            "SELECT time_utc, close FROM deribit.index_1m WHERE time_utc >= ? AND time_utc <= ? ORDER BY time_utc",
            [first - timedelta(minutes=5), last],
        ).fetchall()
    elif has_candles:
        index_bars = store.execute(
            "SELECT time_utc, close FROM candles.index_1m WHERE time_utc >= ? AND time_utc <= ? ORDER BY time_utc",
            [first - timedelta(minutes=5), last],
        ).fetchall()
        raw_c = store.execute(
            """
            SELECT time_utc, symbol, candle_type, open, close
            FROM candles.candles_1m
            WHERE expiry = ? AND time_utc >= ? AND time_utc <= ?
            ORDER BY time_utc, CASE WHEN candle_type = 'trade' THEN 0 ELSE 1 END
            """,
            [expiry, first - timedelta(minutes=2), last],
        ).fetchall()
        best_close = {}
        best_open = {}
        for t_utc, sym, ctype, open_px, close_px in raw_c:
            if open_px is not None and open_px > 0 and (t_utc, sym) not in best_open:
                best_open[(t_utc, sym)] = Decimal(str(open_px))
                candle_open_by_time[t_utc][sym] = Decimal(str(open_px))
            q_at = t_utc + timedelta(minutes=1)
            if close_px is not None and close_px > 0 and q_at <= last and (q_at, sym) not in best_close:
                best_close[(q_at, sym)] = (q_at, sym, Decimal(str(close_px)), ctype)
        candle_rows = sorted(best_close.values(), key=itemgetter(0, 1))
        for row in candle_rows:
            candle_close_histories[row[1]].append(row)
        if candle_rows:
            covered_buckets = option_ticks.covered_tick_buckets(store, first, last)

    clocks = {} if is_deribit else {i: clock_at(start, i) for i in exits}
    observed_clocks = (
        set()
        if is_deribit
        else {epoch(stamp) for stamp in clocks.values() if stamp <= last}
    )
    latest_ticks = {}
    latest_candles = {}
    tick_cursor = 0
    candle_cursor = 0
    idx_cursor = 0
    for entry, rules, _, rows in sorted(specs, key=itemgetter(0)):
        stamp, entry_day = calendars[entry]
        if not range_start <= entry_day <= range_end or stamp >= last:
            continue
        while tick_cursor < len(ticks) and ticks[tick_cursor][0] <= stamp:
            tick_at, symbol, price = ticks[tick_cursor]
            latest_ticks[symbol] = (tick_at, price)
            tick_cursor += 1
        while candle_cursor < len(candle_rows) and candle_rows[candle_cursor][0] <= stamp:
            c_at, sym, c_px, _ = candle_rows[candle_cursor]
            latest_candles[sym] = (c_at, c_px)
            candle_cursor += 1
        while idx_cursor + 1 < len(index_bars) and index_bars[idx_cursor + 1][0] <= stamp:
            idx_cursor += 1

        spot_override = None
        spot_lookback = timedelta(minutes=15 if is_deribit else 5)
        if index_bars and index_bars[idx_cursor][0] <= stamp and index_bars[idx_cursor][0] >= stamp - spot_lookback:
            spot_override = Decimal(str(index_bars[idx_cursor][1]))

        if not has_candles and not candle_rows and not spot_override:
            selection = option_ticks.select_pair(latest_ticks, stamp)
        else:
            oldest = stamp - (option_ticks.DERIBIT_FRESHNESS if is_deribit else option_ticks.FRESHNESS)
            combined = {
                sym: (ts, px)
                for sym, (ts, px) in latest_ticks.items()
                if ts >= oldest and px > 0
            }
            for sym, (ts, px) in latest_candles.items():
                if sym not in combined and ts >= oldest:
                    combined[sym] = (ts, px)
            for sym, o_px in candle_open_by_time.get(stamp, {}).items():
                if sym not in combined:
                    combined[sym] = (stamp, o_px)
            pairs = option_ticks.paired_prices(
                combined, stamp, freshness=(option_ticks.DERIBIT_FRESHNESS if is_deribit else option_ticks.FRESHNESS)
            )
            if pairs:
                spot = (
                    spot_override
                    if spot_override and spot_override > 0
                    else median(k + c[1] - p[1] for k, (c, p) in pairs.items())
                )
                chosen_k = atm_strike(list(pairs), spot) if spot > 0 else None
                selection = (spot, chosen_k, pairs[chosen_k]) if chosen_k is not None else None
            else:
                selection = None

        if selection is None:
            continue
        spot, strike, opening = selection
        call, put = (item[0] for item in opening)
        time_key = itemgetter(0)
        tick_iter = (
            history[bisect_right(history, stamp, key=time_key) :]
            for history in (histories[call], histories[put])
        )
        from heapq import merge as heapq_merge

        merged_ticks = heapq_merge(*tick_iter, key=time_key)
        available = [i for i in exits if i > entry]
        if is_deribit:
            entry_clocks = {
                i: _deribit_exit_stamp(entry_day, entry, i, end)
                for i in available
            }
            observed_for_entry = {
                epoch(s) for s in entry_clocks.values() if stamp < s <= last
            }
            sched_iter = sorted({s for s in entry_clocks.values() if stamp < s <= last})
            seconds = [epoch(entry_clocks[i]) for i in available]
        else:
            entry_clocks = clocks
            observed_for_entry = observed_clocks
            sched_iter = (clock for clock in clocks.values() if stamp < clock <= last)
            seconds = [epoch(clocks[i]) for i in available]

        if candle_close_histories and not is_deribit:
            merged_candles = heapq_merge(
                candle_close_histories[call][bisect_right(candle_close_histories[call], stamp, key=time_key) :],
                candle_close_histories[put][bisect_right(candle_close_histories[put], stamp, key=time_key) :],
                key=time_key,
            )
            quotes = (
                (epoch(moment), call_price, put_price)
                for moment, call_price, put_price, _ in option_ticks.paired_quotes_hybrid(
                    opening,
                    merged_ticks,
                    merged_candles,
                    sched_iter,
                    covered_buckets=covered_buckets,
                )
            )
        else:
            expiry_settlement = None
            if is_deribit and end <= last and index_bars:
                end_spot = Decimal(str(index_bars[-1][1]))
                if end_spot > 0:
                    expiry_settlement = (
                        end,
                        max(ZERO, end_spot - Decimal(strike)),
                        max(ZERO, Decimal(strike) - end_spot),
                    )
            quotes = (
                (epoch(moment), call_price, put_price)
                for moment, call_price, put_price in option_ticks.paired_quotes(
                    opening,
                    merged_ticks,
                    sched_iter,
                    freshness=(
                        option_ticks.DERIBIT_HOLD_FRESHNESS
                        if is_deribit
                        else option_ticks.FRESHNESS
                    ),
                    expiry_settlement=expiry_settlement,
                )
            )
        for trade in trades_at_exits(
            opening[0][1], opening[1][1], observed_for_entry, quotes, rules
        ):
            position = bisect_left(seconds, trade.exit_at)
            low = available[position]
            high = low if trade.reason == "scheduled_exit" else available[-1]
            rows.append((entry_day, low, high, spot, strike, call, put, trade))


def by_clock(rows, exits):
    result = {i: [] for i in exits}
    for row in rows:
        for pos in range(bisect_left(exits, row[1]), bisect_right(exits, row[2])):
            result[exits[pos]].append(row)
    return result


def stats(rows, group, request, start_date=None, end_date=None):
    p_start = start_date or request.start_date
    p_end = end_date or request.end_date
    fee_bps = getattr(request, "fee_bps", ZERO) or ZERO
    slippage_points = getattr(request, "slippage_points", ZERO) or ZERO
    has_costs = fee_bps > 0 or slippage_points > 0
    net = costs_total = peak = drawdown = wins_gross = losses_gross = credit = ZERO
    wins = losses = count = 0
    reasons = defaultdict(int)
    best = worst = None
    for day, _, _, spot, _, _, _, trade in rows:
        if not (p_start <= day <= p_end) or day.weekday() not in group:
            continue
        c_pts = (
            straddle_cost_points(
                spot,
                trade.call_entry,
                trade.put_entry,
                trade.call_exit,
                trade.put_exit,
                fee_bps,
                slippage_points,
            )
            if has_costs
            else ZERO
        )
        costs_total += c_pts
        pnl = trade.pnl_points - c_pts
        drawdown = max(
            drawdown, trade.max_drawdown_points + c_pts, peak - (net + trade.trough_pnl_points - c_pts)
        )
        peak = max(peak, net + trade.peak_pnl_points)
        net += pnl
        credit += trade.entry_premium
        count += 1
        reasons[trade.reason] += 1
        best = pnl if best is None else max(best, pnl)
        worst = pnl if worst is None else min(worst, pnl)
        wins += pnl > 0
        losses += pnl < 0
        wins_gross += max(pnl, ZERO)
        losses_gross += max(-pnl, ZERO)
    quantity = request.lot_size * BTC_PER_LOT
    gross_pts = net + costs_total
    gross_val = gross_pts * quantity
    fees_val = costs_total * quantity
    net_val = net * quantity
    initial = request.initial_capital_usd
    requested = trading_days(p_start, p_end, group)
    return {
        "requested": requested,
        "skipped": requested - count,
        "trades": count,
        "wins": wins,
        "losses": losses,
        "breakeven": count - wins - losses,
        "win_rate": float(wins / count) if count else None,
        "gross_usd": float(gross_val.quantize(CENTS)) if count else None,
        "gross_inr": float((gross_val * INR_PER_USD).quantize(CENTS)) if count else None,
        "fees_usd": float(fees_val.quantize(CENTS)) if count else None,
        "net_usd": float(net_val.quantize(CENTS)) if count else None,
        "net_inr": float((net_val * INR_PER_USD).quantize(CENTS)) if count else None,
        "gross_profit_usd": float((wins_gross * quantity).quantize(CENTS))
        if count
        else None,
        "gross_loss_usd": float((losses_gross * quantity).quantize(CENTS))
        if count
        else None,
        "best_trade_usd": float((best * quantity).quantize(CENTS)) if count else None,
        "worst_trade_usd": float((worst * quantity).quantize(CENTS)) if count else None,
        "average_usd": float((net_val / count).quantize(CENTS)) if count else None,
        "initial_capital_usd": float(initial),
        "ending_equity_usd": float((initial + net_val).quantize(CENTS))
        if count
        else None,
        "capital_return": float(net_val / initial) if count else None,
        "premium_return": float(net / credit) if credit else None,
        "drawdown_usd": float((drawdown * quantity).quantize(CENTS)) if count else None,
        "drawdown_inr": float((drawdown * quantity * INR_PER_USD).quantize(CENTS))
        if count
        else None,
        "profit_factor": float(wins_gross / losses_gross) if losses_gross else None,
        "stop_loss_exits": reasons["stop_loss"],
        "take_profit_exits": reasons["take_profit"],
        "scheduled_exits": reasons["scheduled_exit"],
    }


def serializable_trade(row):
    day, low, high, spot, strike, call, put, trade = row
    return [day.isoformat(), low, high, spot, strike, call, put, asdict(trade)]


def threshold_result(prefix, value, unit):
    if unit == "usd":
        return {f"{prefix}_usd": float(value)}
    return {f"{prefix}_value": float(value), f"{prefix}_unit": unit}


def run_batch(request, directory, progress):
    entries, exits = clock_grid_for(request)
    pairs = [(entry, [exit for exit in exits if exit > entry]) for entry in entries]
    exits_by_entry = {entry: allowed for entry, allowed in pairs if allowed}
    thresholds = list(product(request.stop_values, request.take_values))
    periods = (
        request.resolved_periods
        if hasattr(request, "resolved_periods")
        else [type("Period", (), {"label": f"{request.start_date} → {request.end_date}", "start_date": request.start_date, "end_date": request.end_date})()]
    )
    total = (
        sum(map(len, exits_by_entry.values()))
        * len(thresholds)
        * len(request.weekday_groups)
        * len(periods)
    )
    if not total:
        raise InsufficientHistory(
            "Choose at least one scheduled exit after entry and at or before expiry."
        )
    rules_by_threshold = {
        (stop, target): StraddleRules(
            stop_loss=CombinedExitThreshold(unit=request.stop_unit, value=stop).to_premium_threshold(
                request.lot_size
            ),
            take_profit=CombinedExitThreshold(unit=request.take_unit, value=target).to_premium_threshold(
                request.lot_size
            ),
        )
        for stop, target in thresholds
    }
    variant_settings = (
        (entry, stop, target) for entry in exits_by_entry for stop, target in thresholds
    )
    min_start = min(p.start_date for p in periods)
    max_end = max(p.end_date for p in periods)
    completed = with_trades = trade_log_rows = 0
    top = []
    with (
        closing(option_ticks.connect()) as store,
        gzip_open(directory / "runs.jsonl.gz", "wt") as log,
    ):
        has_candles = option_ticks.has_candles(store)
        has_deribit = option_ticks.has_deribit(store)
        first_tick, last_tick = option_ticks.coverage(store)
        observed_through = option_ticks.replay_end(
            store, cutoff=option_ticks.utc_time(datetime.now(UTC).timestamp())
        )
        lo_exp = max(min_start, local_date(first_tick))
        hi_exp = min(max_end, local_date(observed_through)) + timedelta(days=1)
        unions = ["SELECT DISTINCT expiry FROM contracts WHERE expiry BETWEEN ? AND ?"]
        params = [lo_exp, hi_exp]
        if has_candles:
            unions.append("SELECT DISTINCT expiry FROM candles.candles_1m WHERE expiry BETWEEN ? AND ?")
            params.extend([lo_exp, hi_exp])
        if has_deribit:
            unions.append("SELECT DISTINCT expiry FROM deribit.contracts WHERE expiry BETWEEN ? AND ?")
            params.extend([lo_exp, hi_exp])
        exp_rows = store.execute(" UNION ".join(unions) + " ORDER BY expiry", params).fetchall()
        expiries = [
            expiry
            for (expiry,) in exp_rows
            if any(
                p.start_date <= expiry <= p.end_date + timedelta(days=1)
                for p in periods
            )
        ]
        indexed = enumerate(variant_settings)
        while block := list(islice(indexed, 4)):
            specs = [
                (entry, rules_by_threshold[stop, target], variant, [])
                for variant, (entry, stop, target) in block
            ]
            current = {
                "entry_ist": label(specs[0][0]),
                **threshold_result("stop", block[0][1][1], request.stop_unit),
                **threshold_result("take", block[0][1][2], request.take_unit),
            }
            progress(
                {
                    "phase": "Preparing hybrid tick & candle replays",
                    "completed": completed,
                    "total": total,
                    "current": current,
                }
            )
            for number, expiry in enumerate(expiries, 1):
                session_outcomes(
                    store, expiry, observed_through, request, exits, specs,
                    has_candles=has_candles, has_deribit=has_deribit, min_start=min_start, max_end=max_end,
                )
                if number % 20 == 0:
                    progress(
                        {
                            "phase": "Preparing hybrid tick & candle replays",
                            "completed": completed,
                            "total": total,
                            "prepared": number,
                            "prepare_total": len(expiries),
                            "current": current,
                        }
                    )
            for (_, (_, stop, target)), (entry, _, variant, rows) in zip(
                block, specs, strict=True
            ):
                allowed = exits_by_entry[entry]
                with gzip_open(
                    directory / f"variant-{variant}.json.gz", "wt", compresslevel=3
                ) as output:
                    dump(
                        [serializable_trade(row) for row in rows],
                        output,
                        default=str,
                        separators=(",", ":"),
                    )
                clocks = by_clock(rows, allowed)
                for period in periods:
                    period_lbl = period.label or f"{period.start_date.isoformat()} → {period.end_date.isoformat()}"
                    for exit in allowed:
                        for group in request.weekday_groups:
                            info = {
                                "run_id": completed + 1,
                                "period_label": period_lbl,
                                "start_date": period.start_date.isoformat(),
                                "end_date": period.end_date.isoformat(),
                                "entry_ist": label(entry),
                                "exit_ist": label(exit),
                                "exit_next_day": entry < MINUTES - EXPIRY_MINUTE <= exit,
                                "weekday_group": ", ".join(
                                    WEEKDAYS[i] for i in sorted(group)
                                ),
                                **threshold_result("stop", stop, request.stop_unit),
                                **threshold_result("take", target, request.take_unit),
                            }
                            progress(
                                {
                                    "phase": "Running configurations",
                                    "completed": completed,
                                    "total": total,
                                    "current": info,
                                }
                            )
                            result = {
                                **info,
                                "lot_size": request.lot_size,
                                "step": request.step,
                                "exit_step": request.exit_step,
                                **stats(clocks[exit], group, request, period.start_date, period.end_date),
                            }
                            log.write(
                                dumps(
                                    {
                                        "variant": variant,
                                        "offset": exit,
                                        "days": sorted(group),
                                        "result": result,
                                    }
                                )
                                + "\n"
                            )
                            completed += 1
                            trade_log_rows += result["trades"] * 3
                            if result["trades"]:
                                with_trades += 1
                                top.append(result)
                                if len(top) == 100:
                                    top = nlargest(
                                        50,
                                        top,
                                        key=lambda item: (
                                            item["net_usd"] if item["net_usd"] is not None else item["gross_usd"],
                                            -item["run_id"],
                                        ),
                                    )
    return {
        "combinations": total,
        "combinations_with_trades": with_trades,
        "trade_log_rows": trade_log_rows,
        "data_end_utc": last_tick.isoformat(timespec="seconds") + "Z",
        "top": nlargest(
            50,
            top,
            key=lambda item: (
                item["net_usd"] if item["net_usd"] is not None else item["gross_usd"],
                -item["run_id"],
            ),
        ),
    }
