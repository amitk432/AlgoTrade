from bisect import bisect_right
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from itertools import groupby
from math import sqrt

from app.backtesting.portfolio import Portfolio
from app.backtesting.reports import percentages
from app.core.exceptions import InsufficientHistory
from app.services import option_ticks
from app.services.finance_math import DEFAULT_OPTION_TAKER_FEE_RATE
from app.strategies import btc_atm_straddle as strategy
from app.strategies.btc_atm_straddle import (
    BTC_PER_LOT,
    StraddleRules,
    exit_limit_points,
    exit_thresholds,
    straddle_cost_points,
)

INR_PER_USD = Decimal(85)
DEFAULT_DELTA_FEE_BPS = Decimal(str(DEFAULT_OPTION_TAKER_FEE_RATE * 10_000))  # shared with live


@dataclass(frozen=True)
class StraddleResult:
    return_pct: float
    drawdown_pct: float
    traded_sessions: int
    requested_sessions: int


@dataclass(frozen=True)
class StraddleTrade:
    spot: Decimal
    strike: Decimal
    call_symbol: str
    put_symbol: str
    premium_trade: strategy.PremiumTrade
    entry_at: datetime | None = None
    data_source: str = "ticks"
    spot_source: str = "parity"
    spot_at_exit: Decimal | None = None

    def leg_fills(self, entry):
        premium = self.premium_trade
        entry_ist = fill_clock(entry)
        exit_time = datetime.fromtimestamp(premium.exit_at, strategy.IST)
        exit_ist = fill_clock(exit_time)
        return {
            "ce": {
                "symbol": self.call_symbol,
                "entry_ist": entry_ist,
                "entry_price": str(premium.call_entry),
                "exit_ist": exit_ist,
                "exit_price": str(premium.call_exit),
            },
            "pe": {
                "symbol": self.put_symbol,
                "entry_ist": entry_ist,
                "entry_price": str(premium.put_entry),
                "exit_ist": exit_ist,
                "exit_price": str(premium.put_exit),
            },
        }


def fill_clock(stamp):
    return stamp.isoformat(
        timespec="microseconds" if stamp.second or stamp.microsecond else "minutes"
    )


def select_straddle_opening(store, expiry_day, start):
    if option_ticks.is_legacy_session(store, expiry_day) or option_ticks.has_candles(store):
        return option_ticks.select_pair_with_context(store, expiry_day, start)
    picked = option_ticks.select_pair(
        option_ticks.recent_prices(store, expiry_day, start), start
    )
    return (*picked, "ticks", "parity") if picked else None


def straddle_entry_reference(start, end, rules, weekdays):
    # Only inspect recent openings. The preview never runs the backtest or scans its full range.
    with closing(option_ticks.connect()) as store:
        data_end = option_ticks.replay_end(store)
        if data_end is None:
            return None
        latest_ist = data_end.replace(tzinfo=UTC).astimezone(strategy.IST)
        last_day = min(end, latest_ist.date())
        has_deribit = option_ticks.has_legacy_archive(store)
        for offset in range(min(14, (last_day - start).days + 1)):
            day = last_day - timedelta(days=offset)
            entry = datetime.combine(day, rules.entry_time, strategy.IST)
            if day.weekday() not in weekdays or entry >= latest_ist:
                continue
            expiry_day, _, _ = option_ticks.session_schedule(
                day, rules.entry_time, rules, has_deribit_archive=has_deribit
            )
            chosen = select_straddle_opening(
                store, expiry_day, option_ticks.utc_time(entry.timestamp())
            )
            if chosen is not None:
                call, put = chosen[2]
                return {
                    "entry_ist": entry.isoformat(timespec="minutes"),
                    "premium_points": str(call[1] + put[1]),
                }
    return None


async def find_trade(
    expiry_day, entry, exit_at, rules, *, store, data_end, covered_buckets=None, on_quote=None
):
    start = option_ticks.utc_time(entry)
    end = option_ticks.utc_time(exit_at)
    if data_end is None or start >= data_end:
        return None
    is_deribit = option_ticks.is_legacy_session(store, expiry_day)
    has_candles = option_ticks.has_candles(store)
    chosen = None
    if getattr(rules, "prem_diff_filter_enabled", False):
        scan_before_s = int(getattr(rules, "prem_diff_scan_before_minutes", 30) or 0) * 60
        max_pct = Decimal(str(getattr(rules, "max_prem_diff_pct", 10)))
        for cand_ts in range(int(entry) - scan_before_s, int(entry) + 1, 60):
            cand = select_straddle_opening(store, expiry_day, option_ticks.utc_time(cand_ts))
            if cand is None:
                continue
            (_, c_px, _), (_, p_px, _) = cand[2]
            low = min(c_px, p_px)
            if low > 0 and (abs(c_px - p_px) / low * Decimal(100)) <= max_pct:
                chosen = cand
                start = option_ticks.utc_time(cand_ts)
                entry = cand_ts
                break
        if chosen is None:
            if not getattr(rules, "prem_diff_enter_on_timeout", False):
                return None
            chosen = select_straddle_opening(store, expiry_day, start)
    else:
        chosen = select_straddle_opening(store, expiry_day, start)
    if chosen is None:
        return None
    spot, strike, opening, entry_source, spot_source = chosen
    (call, call_entry, _), (put, put_entry, _) = opening
    events = option_ticks.events(store, expiry_day, start, min(end, data_end), (call, put))
    if not is_deribit and has_candles:
        candles = option_ticks.candle_events(store, expiry_day, start, min(end, data_end), (call, put))
        used_candles = entry_source != "ticks"
        used_ticks = entry_source in ("ticks", "hybrid")

        def quote_iter():
            nonlocal used_candles, used_ticks
            for stamp, call_price, put_price, candle_step in option_ticks.paired_quotes_hybrid(
                opening,
                events,
                candles,
                (end,) if end <= data_end else (),
                covered_buckets=covered_buckets,
            ):
                if candle_step:
                    used_candles = True
                elif stamp != end:
                    used_ticks = True
                yield stamp.replace(tzinfo=UTC).timestamp(), call_price, put_price

        quotes = quote_iter()
    else:
        used_candles, used_ticks = False, True
        expiry_settlement = None
        if is_deribit:
            exp_utc = option_ticks.utc_time(
                datetime.combine(
                    expiry_day,
                    option_ticks.expiry_clock_for(expiry_day, has_deribit_archive=True),
                    strategy.IST,
                ).timestamp()
            )
            if end >= exp_utc and exp_utc <= data_end:
                end_spot = option_ticks.spot_at(store, exp_utc)
                if end_spot is not None and end_spot > 0:
                    ce_settle = max(Decimal(0), end_spot - Decimal(strike))
                    pe_settle = max(Decimal(0), Decimal(strike) - end_spot)
                    expiry_settlement = (exp_utc, ce_settle, pe_settle)
        quotes = (
            (stamp.replace(tzinfo=UTC).timestamp(), call_price, put_price)
            for stamp, call_price, put_price in option_ticks.paired_quotes(
                opening,
                events,
                (end,) if end <= data_end else (),
                freshness=(
                    option_ticks.DERIBIT_HOLD_FRESHNESS
                    if is_deribit
                    else option_ticks.FRESHNESS
                ),
                expiry_settlement=expiry_settlement,
            )
        )
    premium = strategy.short_trade_on_quotes(
        call_entry, put_entry, exit_at, quotes, rules, spot=spot, on_quote=on_quote
    )
    if premium is None:
        return None
    source = (
        "deribit_ticks"
        if is_deribit
        else "ticks"
        if used_ticks and not used_candles
        else "candles_1m"
        if used_candles and not used_ticks
        else "hybrid"
    )
    exit_spot = option_ticks.spot_at(store, option_ticks.utc_time(premium.exit_at))
    return StraddleTrade(
        spot,
        strike,
        call,
        put,
        premium,
        data_source=source,
        spot_source=spot_source,
        spot_at_exit=exit_spot if exit_spot is not None else spot,
    )


def premium_imbalanced(call, put):
    higher = max(call, put)
    return higher > 0 and higher >= 3 * min(call, put)


def find_rebalanced_trades(
    expiry_day, entry, exit_at, rules, *, store, data_end, on_quote=None
):
    start = option_ticks.utc_time(entry)
    end = option_ticks.utc_time(exit_at)
    if data_end is None or start >= data_end:
        return []
    has_candles = option_ticks.has_candles(store)
    latest = option_ticks.recent_prices(store, expiry_day, start)
    if has_candles:
        chosen_ctx = option_ticks.select_pair_with_context(store, expiry_day, start, latest)
        if chosen_ctx is None:
            return []
        spot, strike, opening, entry_source, spot_source = chosen_ctx
        chosen = (spot, strike, opening)
        candle_rows = option_ticks.candle_events(store, expiry_day, start, min(end, data_end))
    else:
        chosen = option_ticks.select_pair(latest, start)
        if chosen is None:
            return []
        entry_source, spot_source = "ticks", "parity"
        candle_rows = []
    # Seed latest with opening quotes so 1m entries stay fresh across transitions
    for sym, px, ts in chosen[2]:
        latest.setdefault(sym, (ts, px))

    def updates():
        tick_rows = option_ticks.events(store, expiry_day, start, min(end, data_end))
        stream = merge_streams(tick_rows, candle_rows)
        for stamp, simultaneous in groupby(stream, key=lambda event: event[0]):
            changed = set()
            for _, kind, symbol, price in simultaneous:
                if kind == "tick" or symbol not in latest or (stamp - latest[symbol][0]) >= timedelta(minutes=2):
                    latest[symbol] = (stamp, price)
                    changed.add(symbol)
            yield stamp, changed
        if end <= data_end:
            yield end, set()

    def merge_streams(ticks, candles):
        from heapq import merge

        return merge(
            ((s, "tick", sym, px) for s, sym, px in ticks),
            ((s, "candle", sym, px) for s, sym, px, _ in candles),
            key=lambda item: item[0],
        )

    timeline = updates()
    armed = True
    completed = []

    def quotes(call, put):
        for stamp, changed in timeline:
            if stamp != end and call not in changed and put not in changed:
                continue
            left, right = latest[call], latest[put]
            if min(left[0], right[0]) >= stamp - option_ticks.FRESHNESS:
                yield stamp.replace(tzinfo=UTC).timestamp(), left[1], right[1]

    def roll_when(call_price, put_price):
        nonlocal armed
        if not premium_imbalanced(call_price, put_price):
            armed = True
            return False
        return armed

    while chosen is not None:
        spot, strike, opening = chosen
        (call, call_entry, _), (put, put_entry, _) = opening
        if call_entry + put_entry <= 0:
            break

        premium = strategy.short_trade_on_quotes(
            call_entry,
            put_entry,
            exit_at,
            quotes(call, put),
            rules,
            roll_when=roll_when,
            spot=spot,
            on_quote=on_quote,
        )
        if premium is None:
            # Omit sessions with an open position lacking a valid closing quote.
            return []
        exit_spot = option_ticks.spot_at(store, option_ticks.utc_time(premium.exit_at))
        completed.append(
            StraddleTrade(
                spot, strike, call, put, premium,
                start.replace(tzinfo=UTC).astimezone(strategy.IST),
                data_source="hybrid" if has_candles and candle_rows else entry_source,
                spot_source=spot_source,
                spot_at_exit=exit_spot if exit_spot is not None else spot,
            )
        )
        if premium.reason != "premium_imbalance" or premium.exit_at >= exit_at:
            break
        start = option_ticks.utc_time(premium.exit_at)
        if has_candles:
            next_ctx = option_ticks.select_pair_with_context(store, expiry_day, start, latest)
            chosen = next_ctx[:3] if next_ctx else None
        else:
            chosen = option_ticks.select_pair(latest, start)
        if chosen is not None:
            call_open, put_open = chosen[2]
            # A replacement that is already imbalanced must first move below 3×.
            armed = not premium_imbalanced(call_open[1], put_open[1])
    return completed


async def replay_sessions(
    start, end, clock, rules, *, archive_root=None, weekdays=range(7),
    excluded_dates=frozenset(), rebalance_on_imbalance=False, cutoff=None, progress=None,
):
    with closing(option_ticks.connect(archive_root)) as store:
        data_end = option_ticks.replay_end(store, cutoff=cutoff)
        has_deribit = option_ticks.has_legacy_archive(store)
        covered_buckets = None
        if data_end is not None and option_ticks.has_candles(store):
            span_start = datetime.combine(start, clock, strategy.IST) - option_ticks.FRESHNESS
            covered_buckets = option_ticks.covered_tick_buckets(
                store,
                option_ticks.utc_time(span_start.timestamp()),
                min(data_end, datetime.combine(end + timedelta(days=2), time.min)),
            )
        total = (end - start).days + 1
        for offset in range(total):
            if progress and offset % max(1, total // 100) == 0:
                progress({"processed": offset, "total": total, "unit": "days"})
            day = start + timedelta(days=offset)
            if day.weekday() not in weekdays or day in excluded_dates:
                continue
            expiry_day, expiry, exit_at = option_ticks.session_schedule(
                day, clock, rules, has_deribit_archive=has_deribit
            )
            entry = datetime.combine(day, clock, strategy.IST)
            if rebalance_on_imbalance:
                trades = find_rebalanced_trades(
                    expiry_day, int(entry.timestamp()), exit_at, rules, store=store, data_end=data_end
                )
                for trade in trades or (None,):
                    yield entry, expiry, trade
                continue
            kwargs = {"covered_buckets": covered_buckets} if covered_buckets is not None else {}
            trade = await find_trade(
                expiry_day,
                int(entry.timestamp()),
                exit_at,
                rules,
                store=store,
                data_end=data_end,
                **kwargs,
            )
            yield entry, expiry, trade


async def summarize_inr(
    start,
    end,
    clock,
    rules,
    lot_size,
    *,
    weekdays=range(7),
    initial_capital_usd=Decimal(1000),
    excluded_dates=frozenset(),
    rebalance_on_imbalance=False,
    fee_bps=Decimal(0),
    slippage_points=Decimal(0),
    progress=None,
):
    btc_quantity = lot_size * BTC_PER_LOT
    inr_per_point = btc_quantity * INR_PER_USD
    has_costs = fee_bps > 0 or slippage_points > 0

    def inr(points):
        return str((points * inr_per_point).quantize(Decimal("0.01")))

    def return_pct(points, entry_premium):
        if entry_premium == 0:
            return None
        return str((points * 100 / entry_premium).quantize(Decimal("0.01")))

    profit = loss = peak = drawdown = Decimal(0)
    net_profit = net_loss = net_peak = net_drawdown = total_costs = total_commission = Decimal(0)
    commission_fee_bps = fee_bps if fee_bps > 0 else DEFAULT_DELTA_FEE_BPS
    ce_entries = pe_entries = Decimal(0)
    trades = []
    daily_returns = []
    source_counts = {"ticks": 0, "hybrid": 0, "candles_1m": 0, "deribit_ticks": 0}
    win_streak = loss_streak = max_win_streak = max_loss_streak = 0
    requested_dates = set(excluded_dates)
    traded_dates = set()
    async for entry, _, trade in replay_sessions(
        start, end, clock, rules, weekdays=weekdays, excluded_dates=excluded_dates,
        rebalance_on_imbalance=rebalance_on_imbalance,
        cutoff=option_ticks.utc_time(datetime.now(UTC).timestamp()),
        progress=progress,
    ):
        requested_dates.add(entry.date())
        if trade is None:
            continue
        traded_dates.add(entry.date())
        opened = trade.entry_at or entry
        premium = trade.premium_trade
        ce_entries += premium.call_entry
        pe_entries += premium.put_entry
        cost_pts = (
            straddle_cost_points(
                trade.spot,
                premium.call_entry,
                premium.put_entry,
                premium.call_exit,
                premium.put_exit,
                fee_bps,
                slippage_points,
            )
            if has_costs
            else Decimal(0)
        )
        net_pts = premium.pnl_points - cost_pts
        total_costs += cost_pts
        commission_pts = straddle_cost_points(
            trade.spot,
            premium.call_entry,
            premium.put_entry,
            premium.call_exit,
            premium.put_exit,
            commission_fee_bps,
            Decimal(0),
        )
        total_commission += commission_pts
        starting_pnl = profit - loss
        drawdown = max(
            drawdown,
            premium.max_drawdown_points,
            peak - (starting_pnl + premium.trough_pnl_points),
        )
        peak = max(peak, starting_pnl + premium.peak_pnl_points)
        profit += max(premium.pnl_points, 0)
        loss += max(-premium.pnl_points, 0)

        starting_net = net_profit - net_loss
        net_drawdown = max(
            net_drawdown,
            premium.max_drawdown_points + cost_pts,
            net_peak - (starting_net + premium.trough_pnl_points - cost_pts),
        )
        net_peak = max(net_peak, starting_net + premium.peak_pnl_points)
        net_profit += max(net_pts, 0)
        net_loss += max(-net_pts, 0)

        eval_pts = net_pts if has_costs else premium.pnl_points
        if eval_pts > 0:
            win_streak += 1
            loss_streak = 0
            max_win_streak = max(max_win_streak, win_streak)
        elif eval_pts < 0:
            loss_streak += 1
            win_streak = 0
            max_loss_streak = max(max_loss_streak, loss_streak)
        daily_returns.append(float(eval_pts * btc_quantity / initial_capital_usd) if initial_capital_usd > 0 else 0.0)
        src = getattr(trade, "data_source", "ticks")
        source_counts[src] = source_counts.get(src, 0) + 1

        legs = trade.leg_fills(opened)
        for side, opening, closing_price in (
            ("ce", premium.call_entry, premium.call_exit),
            ("pe", premium.put_entry, premium.put_exit),
        ):
            leg_pnl = opening - closing_price
            mark = premium.call_exit_mark if side == "ce" else premium.put_exit_mark
            if mark is not None:
                legs[side]["observed_exit_price"] = str(mark)
            legs[side].update(
                gross_pnl_inr=inr(leg_pnl), return_pct=return_pct(leg_pnl, opening)
            )
        stop_prem, target_prem = exit_thresholds(
            premium.entry_premium,
            rules.stop_loss.premium_change(premium.entry_premium),
            rules.take_profit.premium_change(premium.entry_premium),
            rules.max_exit_points,
        )
        if has_costs or trade.spot_at_exit is not None:
            strike_val = Decimal(trade.strike)
        trade_row = {
            "date": entry.date().isoformat(),
            "exit_reason": premium.reason,
            "strike": format(Decimal(trade.strike).normalize(), "f"),
            "spot_at_entry": str(trade.spot),
            "cumulative_pnl_inr": inr(profit - loss),
            "holding_minutes": int((premium.exit_at - opened.timestamp()) // 60),
            **legs,
            "combined_entry_price_usd": str(premium.entry_premium),
            "initial_sl_premium": str(stop_prem),
            "tp_target_premium": str(target_prem),
            "gross_pnl_inr": inr(premium.pnl_points),
            "return_pct": return_pct(premium.pnl_points, premium.entry_premium),
        }
        if premium.protected_sl_premium is not None:
            trade_row["protected_sl_premium"] = str(premium.protected_sl_premium)
        if not premium.tp_enabled_at_exit:
            trade_row["tp_enabled_at_exit"] = False
        if has_costs or trade.spot_at_exit is not None:
            trade_row["spot_at_exit"] = str(trade.spot_at_exit) if trade.spot_at_exit is not None else str(trade.spot)
            trade_row["sl_lower_spot"] = str(max(Decimal(0), strike_val - stop_prem).quantize(Decimal("0.01")))
            trade_row["sl_upper_spot"] = str((strike_val + stop_prem).quantize(Decimal("0.01")))
            trade_row["commission_inr"] = inr(commission_pts)
        if src != "ticks" or has_costs:
            trade_row["data_source"] = src
        if has_costs:
            trade_row["costs_inr"] = inr(cost_pts)
            trade_row["net_pnl_inr"] = inr(net_pts)
            trade_row["cumulative_net_pnl_inr"] = inr(net_profit - net_loss)
        trades.append(trade_row)

    if not trades:
        raise InsufficientHistory(
            "No complete BTC ATM straddle trades in the selected date range"
        )

    combined_entries = ce_entries + pe_entries
    gross_pts = profit - loss
    net_pts_total = net_profit - net_loss
    effective_pts = net_pts_total if has_costs else gross_pts
    pnl_usd = effective_pts * btc_quantity
    effective_dd = net_drawdown if has_costs else drawdown

    sharpe = None
    if len(daily_returns) > 1:
        mean_r = sum(daily_returns) / len(daily_returns)
        var_r = sum((r - mean_r) ** 2 for r in daily_returns) / (len(daily_returns) - 1)
        if var_r > 0:
            sharpe = round(mean_r / sqrt(var_r) * sqrt(365), 2)

    def rounded(value):
        return str(value.quantize(Decimal("0.01")))

    summary = {
        "inr_per_usd": str(INR_PER_USD),
        "gross_pnl_inr": inr(gross_pts),
        "return_pct": return_pct(gross_pts, combined_entries),
        "gross_profit_inr": inr(profit),
        "gross_loss_inr": inr(loss),
        "max_drawdown_inr": inr(drawdown),
        "traded_sessions": len(traded_dates),
        "requested_sessions": len(requested_dates),
        "weekdays": ",".join(map(str, sorted(weekdays))),
        "initial_capital_usd": rounded(initial_capital_usd),
        "ending_equity_usd": rounded(initial_capital_usd + pnl_usd),
        "capital_return_pct": return_pct(pnl_usd, initial_capital_usd),
        "average_strike": rounded(
            sum(Decimal(t["strike"]) for t in trades) / len(trades)
        ),
        "average_spot_at_entry_usd": rounded(
            sum(Decimal(t["spot_at_entry"]) for t in trades) / len(trades)
        ),
        "average_holding_minutes": rounded(
            Decimal(sum(t["holding_minutes"] for t in trades)) / len(trades)
        ),
        "stop_loss_exits": sum(t["exit_reason"] == "stop_loss" for t in trades),
        "take_profit_exits": sum(t["exit_reason"] == "take_profit" for t in trades),
        "scheduled_exits": sum(t["exit_reason"] == "scheduled_exit" for t in trades),
        "entry_price_totals": {
            "ce_usd": str(ce_entries),
            "pe_usd": str(pe_entries),
            "combined_usd": str(combined_entries),
            "credit_usd": str(
                (combined_entries * btc_quantity).quantize(Decimal("0.01"))
            ),
        },
        "trades": trades,
    }
    if rules.breakeven_enabled:
        summary["breakeven_exits"] = sum(t["exit_reason"] == "breakeven_stop" for t in trades)
    if rules.trailing_sl_enabled:
        summary["trailing_sl_exits"] = sum(t["exit_reason"] == "trailing_stop_loss" for t in trades)
    if any(source_counts[k] for k in ("hybrid", "candles_1m", "deribit_ticks")):
        summary["data_sources"] = {
            k: v for k, v in source_counts.items() if k != "deribit_ticks" or v > 0
        }
    if has_costs:
        summary.update(
            {
                "fee_bps": str(fee_bps),
                "slippage_points": str(slippage_points),
                "total_costs_inr": inr(total_costs),
                "total_commission_inr": inr(total_commission),
                "commission_fee_bps": str(commission_fee_bps),
                "net_pnl_inr": inr(net_pts_total),
                "net_drawdown_inr": inr(effective_dd),
            }
        )
    if sharpe is not None:
        summary["sharpe_ratio"] = sharpe
    if max_win_streak or max_loss_streak:
        summary["max_consecutive_wins"] = max_win_streak
        summary["max_consecutive_losses"] = max_loss_streak
    if excluded_dates:
        summary["coverage_skipped_dates"] = [day.isoformat() for day in sorted(excluded_dates)]
    if rebalance_on_imbalance:
        summary["premium_imbalance_exits"] = sum(t["exit_reason"] == "premium_imbalance" for t in trades)
        summary["reentries"] = len(trades) - len(traded_dates)
    return summary


async def simulate(
    start, end, rules=strategy.DEFAULT_RULES, *, weekdays=range(7),
    excluded_dates=frozenset(), cutoff=None, progress=None,
):
    portfolio = Portfolio()
    completed = 0
    sessions = list(strategy.sessions(start, end, rules, weekdays=weekdays))
    with closing(option_ticks.connect()) as store:
        data_end = option_ticks.replay_end(store, cutoff=cutoff)
        covered_buckets = None
        if data_end is not None and option_ticks.has_candles(store):
            covered_buckets = option_ticks.covered_tick_buckets(
                store,
                option_ticks.utc_time(start) - option_ticks.FRESHNESS,
                min(data_end, option_ticks.utc_time(end)),
            )
        kwargs = {"covered_buckets": covered_buckets} if covered_buckets is not None else {}
        for index, (day, entry, exit_at) in enumerate(sessions):
            if progress and index % max(1, len(sessions) // 100) == 0:
                progress({"processed": index, "total": len(sessions), "unit": "sessions"})
            if datetime.fromtimestamp(entry, strategy.IST).date() in excluded_dates:
                continue
            trade = await find_trade(
                day, entry, exit_at, rules, store=store, data_end=data_end, **kwargs
            )
            if trade is None:
                continue
            portfolio.apply(trade.premium_trade.return_fraction)
            completed += 1
            if portfolio.equity <= 0:
                break

    if not completed:
        raise InsufficientHistory(
            "No complete BTC ATM straddle trades in the selected window"
        )
    performance, drawdown = percentages(portfolio)
    return StraddleResult(performance, drawdown, completed, len(sessions))


def build_straddle_rules(request) -> StraddleRules:
    return StraddleRules(
        max_exit_points=(
            exit_limit_points(request.lot_size, request.max_exit_usd)
            if request.stop_loss is None
            else None
        ),
        entry_time=request.entry_time,
        exit_time=request.exit_time,
        stop_loss=(
            request.stop_loss.to_premium_threshold(request.lot_size)
            if request.stop_loss
            else {"unit": "points", "value": request.stop_loss_points}
        ),
        take_profit=(
            request.take_profit.to_premium_threshold(request.lot_size)
            if request.take_profit
            else {"unit": "points", "value": request.take_profit_points}
        ),
        breakeven_enabled=request.breakeven_enabled,
        breakeven_activation_points=(
            exit_limit_points(request.lot_size, request.breakeven_activation_usd)
            if request.breakeven_enabled
            and request.breakeven_activation_unit == "usd"
            and request.breakeven_activation_usd > 0
            else Decimal(0)
        ),
        breakeven_activation_pct_of_tp=(
            request.breakeven_activation_usd
            if request.breakeven_enabled and request.breakeven_activation_unit == "percent"
            else None
        ),
        breakeven_buffer_points=(
            exit_limit_points(request.lot_size, request.breakeven_buffer_usd)
            if request.breakeven_enabled and request.breakeven_buffer_usd > 0
            else Decimal(0)
        ),
        trailing_sl_enabled=request.trailing_sl_enabled,
        trailing_activation_points=(
            exit_limit_points(request.lot_size, request.trailing_activation_usd)
            if request.trailing_sl_enabled
            and request.trailing_activation_unit == "usd"
            and request.trailing_activation_usd > 0
            else Decimal(0)
        ),
        trailing_activation_pct_of_tp=(
            request.trailing_activation_usd
            if request.trailing_sl_enabled and request.trailing_activation_unit == "percent"
            else None
        ),
        trailing_offset_points=(
            exit_limit_points(request.lot_size, request.trailing_offset_usd)
            if request.trailing_sl_enabled
            and request.trailing_offset_unit == "usd"
            and request.trailing_offset_usd > 0
            else Decimal(0)
        ),
        trailing_offset_pct_of_peak=(
            request.trailing_offset_usd
            if request.trailing_sl_enabled and request.trailing_offset_unit == "percent"
            else None
        ),
        disable_tp_on_trailing=request.disable_tp_on_trailing,
        prem_diff_filter_enabled=getattr(request, "prem_diff_filter_enabled", False),
        max_prem_diff_pct=getattr(request, "max_prem_diff_pct", Decimal(10)),
        prem_diff_scan_before_minutes=getattr(request, "prem_diff_scan_before_minutes", 30),
        prem_diff_enter_on_timeout=getattr(request, "prem_diff_enter_on_timeout", False),
        fee_bps=request.fee_bps,
        slippage_points=request.slippage_points,
    )


class _TimelineRecorder:
    """Sample mark-to-market straddle quotes onto a uniform N-second grid plus entry & exit."""

    def __init__(
        self,
        *,
        start_ts: float,
        strike: Decimal = Decimal(0),
        spot_lookup,
        inr_per_point: Decimal,
        fee_bps: Decimal,
        slippage_points: Decimal,
        interval_seconds: int = 180,
    ):
        self.start_ts = start_ts
        self.strike = strike
        self.next_bucket = start_ts + interval_seconds
        self.interval_seconds = interval_seconds
        self.spot_lookup = spot_lookup
        self.inr_per_point = inr_per_point
        self.fee_bps = fee_bps
        self.commission_fee_bps = fee_bps if fee_bps > 0 else DEFAULT_DELTA_FEE_BPS
        self.slippage_points = slippage_points
        self.has_costs = fee_bps > 0 or slippage_points > 0
        self.rows: list[dict] = []
        self.prev: dict | None = None
        self.last_emitted_ts: float | None = None
        self.opened = False

    def reset_for_leg(self, start_ts: float, *, strike: Decimal = Decimal(0)) -> None:
        self.start_ts = start_ts
        self.strike = strike
        self.next_bucket = start_ts + self.interval_seconds
        self.prev = None
        self.last_emitted_ts = None
        self.opened = False

    def _inr(self, points: Decimal | None) -> str | None:
        if points is None:
            return None
        return str((points * self.inr_per_point).quantize(Decimal("0.01")))

    def _pct(self, points: Decimal, credit: Decimal) -> str | None:
        if credit == 0:
            return None
        return str((points * 100 / credit).quantize(Decimal("0.01")))

    def _build_row(self, ts: float, state: dict, status: str) -> dict:
        stamp_dt = datetime.fromtimestamp(ts, strategy.IST)
        call_entry = state["call_entry"]
        put_entry = state["put_entry"]
        call_px = state["call_price"]
        put_px = state["put_price"]
        credit = state["credit"]
        pnl_pts = state["pnl_points"]
        sl_prem = state["sl_premium"]
        sl_points = state["sl_points"]
        eff_floor = state["effective_sl_floor"]
        spot_val = self.spot_lookup(ts)
        sl_lower = max(Decimal(0), self.strike - sl_prem).quantize(Decimal("0.01")) if self.strike > 0 else None
        sl_upper = (self.strike + sl_prem).quantize(Decimal("0.01")) if self.strike > 0 else None
        if status in ("stop_loss", "trailing_stop_loss", "breakeven_stop") and spot_val is not None:
            sl_spot = str(spot_val)
        elif spot_val is not None and sl_lower is not None and sl_upper is not None:
            sl_spot = str(sl_lower if spot_val < self.strike else sl_upper)
        elif sl_upper is not None:
            sl_spot = str(sl_upper)
        else:
            sl_spot = None
        if sl_points > 0:
            sl_rem_pct = (
                str(((-eff_floor * Decimal(100)) / sl_points).quantize(Decimal("0.1")))
                if eff_floor < 0
                else "0.0"
            )
        else:
            sl_rem_pct = None
        comm_pts = (
            straddle_cost_points(
                spot_val,
                call_entry,
                put_entry,
                call_px,
                put_px,
                self.commission_fee_bps,
                Decimal(0),
            )
            if spot_val is not None and spot_val > 0
            else Decimal(0)
        )
        row = {
            "time_ist": fill_clock(stamp_dt),
            "btc_spot": str(spot_val) if spot_val is not None else None,
            "sl_spot": sl_spot,
            "sl_lower_spot": str(sl_lower) if sl_lower is not None else None,
            "sl_upper_spot": str(sl_upper) if sl_upper is not None else None,
            "call_price": str(call_px),
            "put_price": str(put_px),
            "combined_price": str(call_px + put_px),
            "sl_premium": str(sl_prem.quantize(Decimal("0.01"))),
            "sl_remaining_pct": sl_rem_pct,
            "trail_step": state["trail_step"],
            "sl_floor_inr": self._inr(eff_floor),
            "commission_inr": self._inr(comm_pts),
            "gross_pnl_inr": self._inr(pnl_pts),
            "return_pct": self._pct(pnl_pts, credit),
            "locked_floor_inr": self._inr(state["locked_floor"]),
            "status": status,
        }
        if self.has_costs and spot_val is not None and spot_val > 0:
            est_cost = straddle_cost_points(
                spot_val,
                call_entry,
                put_entry,
                call_px,
                put_px,
                self.fee_bps,
                self.slippage_points,
            )
            net_pts = pnl_pts - est_cost
            row["net_pnl_inr"] = self._inr(net_pts)
            row["net_return_pct"] = self._pct(net_pts, credit)
        elif self.has_costs:
            row["net_pnl_inr"] = row["gross_pnl_inr"]
            row["net_return_pct"] = row["return_pct"]
        return row

    def __call__(
        self,
        *,
        stamp: float,
        call_entry: Decimal,
        put_entry: Decimal,
        call_price: Decimal,
        put_price: Decimal,
        credit: Decimal,
        raw_pnl: Decimal,
        pnl: Decimal,
        peak: Decimal,
        sl_points: Decimal = Decimal(0),
        tp_points: Decimal = Decimal(0),
        sl_premium: Decimal = Decimal(0),
        effective_sl_floor: Decimal = Decimal(0),
        trail_step: int = 0,
        locked_floor: Decimal | None = None,
        be_floor: Decimal | None = None,
        trail_floor: Decimal | None = None,
        reason: str | None = None,
        fill: Decimal = Decimal(0),
    ) -> None:
        del peak, tp_points, be_floor, fill
        if not self.opened:
            init_sl_prem = credit + sl_points
            entry_state = {
                "call_entry": call_entry,
                "put_entry": put_entry,
                "call_price": call_entry,
                "put_price": put_entry,
                "credit": credit,
                "pnl_points": Decimal(0),
                "sl_points": sl_points,
                "sl_premium": init_sl_prem,
                "effective_sl_floor": -sl_points,
                "trail_step": 0,
                "locked_floor": None,
                "guard_status": "open",
            }
            self.rows.append(self._build_row(self.start_ts, entry_state, "entry"))
            self.prev = entry_state
            self.last_emitted_ts = self.start_ts
            self.opened = True

        while self.prev is not None and self.next_bucket < stamp:
            self.rows.append(
                self._build_row(self.next_bucket, self.prev, self.prev["guard_status"])
            )
            self.last_emitted_ts = self.next_bucket
            self.next_bucket += self.interval_seconds

        guard_status = (
            "trailing"
            if (trail_floor is not None and locked_floor == trail_floor)
            else "breakeven"
            if locked_floor is not None
            else "open"
        )
        cur_status = reason if reason is not None else guard_status
        cur_state = {
            "call_entry": call_entry,
            "put_entry": put_entry,
            "call_price": call_price,
            "put_price": put_price,
            "credit": credit,
            "pnl_points": pnl if reason is not None else raw_pnl,
            "sl_points": sl_points,
            "sl_premium": sl_premium,
            "effective_sl_floor": effective_sl_floor,
            "trail_step": trail_step,
            "locked_floor": locked_floor,
            "guard_status": guard_status,
        }
        if stamp == self.next_bucket:
            self.rows.append(self._build_row(stamp, cur_state, cur_status))
            self.last_emitted_ts = stamp
            self.next_bucket += self.interval_seconds
        elif reason is not None:
            if self.last_emitted_ts == stamp and self.rows:
                self.rows[-1] = self._build_row(stamp, cur_state, cur_status)
            else:
                self.rows.append(self._build_row(stamp, cur_state, cur_status))
            self.last_emitted_ts = stamp
        self.prev = cur_state


async def replay_day_timeline(
    target_date,
    clock,
    rules: StraddleRules,
    lot_size: int,
    *,
    rebalance_on_imbalance: bool = False,
    fee_bps: Decimal = Decimal(0),
    slippage_points: Decimal = Decimal(0),
    interval_seconds: int = 180,
    target_entry_ist: str | None = None,
):
    btc_quantity = lot_size * BTC_PER_LOT
    inr_per_point = btc_quantity * INR_PER_USD
    has_costs = fee_bps > 0 or slippage_points > 0
    cutoff = option_ticks.utc_time(datetime.now(UTC).timestamp())

    with closing(option_ticks.connect()) as store:
        data_end = option_ticks.replay_end(store, cutoff=cutoff)
        if data_end is None:
            raise InsufficientHistory("No BTC archive coverage is available.")
        has_deribit = option_ticks.has_legacy_archive(store)
        expiry_day, _, exit_at = option_ticks.session_schedule(
            target_date, clock, rules, has_deribit_archive=has_deribit
        )
        entry_dt = datetime.combine(target_date, clock, strategy.IST)
        start_utc = option_ticks.utc_time(entry_dt.timestamp())
        end_utc = option_ticks.utc_time(exit_at)
        spot_times, spot_prices = option_ticks.spot_series(
            store, start_utc, min(end_utc, data_end), prefer_deribit=option_ticks.is_legacy_session(store, expiry_day)
        )
        fallback_spot: list[Decimal | None] = [None]

        def spot_lookup(ts: float) -> Decimal | None:
            idx = bisect_right(spot_times, ts) - 1
            if idx >= 0 and ts - spot_times[idx] <= 900:
                return spot_prices[idx]
            return fallback_spot[0]

        recorder = _TimelineRecorder(
            start_ts=entry_dt.timestamp(),
            spot_lookup=spot_lookup,
            inr_per_point=inr_per_point,
            fee_bps=fee_bps,
            slippage_points=slippage_points,
            interval_seconds=interval_seconds,
        )

        if rebalance_on_imbalance:
            all_rows: list[dict] = []
            segment_rows: dict[str, list[dict]] = {}

            def on_rebalance_quote(**kw):
                recorder(**kw)

            trades = find_rebalanced_trades(
                expiry_day,
                int(entry_dt.timestamp()),
                exit_at,
                rules,
                store=store,
                data_end=data_end,
                on_quote=on_rebalance_quote,
            )
            if not trades:
                raise InsufficientHistory(
                    f"No complete BTC ATM straddle trade found on {target_date.isoformat()}."
                )
            # Rebalanced mode may produce multiple sequential trades; run separate timelines per trade cleanly.
            picked_trade = trades[-1]
            for leg_trade in trades:
                leg_opened = leg_trade.entry_at or entry_dt
                leg_key = fill_clock(leg_opened)
                if target_entry_ist and leg_key == target_entry_ist:
                    picked_trade = leg_trade
                    break
            leg_opened = picked_trade.entry_at or entry_dt
            fallback_spot[0] = picked_trade.spot
            recorder.reset_for_leg(leg_opened.timestamp())
            recorder.rows.clear()
            # Re-replay just from entry_dt cleanly when single or match requested leg
            single_trade = await find_trade(
                expiry_day,
                int(leg_opened.timestamp()),
                exit_at,
                rules,
                store=store,
                data_end=data_end,
                on_quote=recorder,
            )
            if single_trade is not None and not target_entry_ist:
                picked_trade = single_trade
            rows_out = recorder.rows or all_rows
            del segment_rows
        else:
            covered_buckets = None
            if option_ticks.has_candles(store):
                span_start = entry_dt - option_ticks.FRESHNESS
                covered_buckets = option_ticks.covered_tick_buckets(
                    store,
                    option_ticks.utc_time(span_start.timestamp()),
                    min(end_utc, data_end),
                )
            kwargs = {"covered_buckets": covered_buckets} if covered_buckets is not None else {}
            picked_trade = await find_trade(
                expiry_day,
                int(entry_dt.timestamp()),
                exit_at,
                rules,
                store=store,
                data_end=data_end,
                on_quote=recorder,
                **kwargs,
            )
            if picked_trade is None:
                raise InsufficientHistory(
                    f"No complete BTC ATM straddle trade found on {target_date.isoformat()}."
                )
            fallback_spot[0] = picked_trade.spot
            rows_out = recorder.rows

    premium = picked_trade.premium_trade
    opened = picked_trade.entry_at or entry_dt
    exit_dt = datetime.fromtimestamp(premium.exit_at, strategy.IST)
    commission_fee_bps = fee_bps if fee_bps > 0 else DEFAULT_DELTA_FEE_BPS
    cost_pts = (
        straddle_cost_points(
            picked_trade.spot,
            premium.call_entry,
            premium.put_entry,
            premium.call_exit,
            premium.put_exit,
            fee_bps,
            slippage_points,
        )
        if has_costs
        else Decimal(0)
    )
    commission_pts = straddle_cost_points(
        picked_trade.spot,
        premium.call_entry,
        premium.put_entry,
        premium.call_exit,
        premium.put_exit,
        commission_fee_bps,
        Decimal(0),
    )
    net_pts = premium.pnl_points - cost_pts

    def inr_str(points: Decimal) -> str:
        return str((points * inr_per_point).quantize(Decimal("0.01")))

    def pct_str(points: Decimal, base: Decimal) -> str | None:
        return None if base == 0 else str((points * 100 / base).quantize(Decimal("0.01")))

    strike_val = Decimal(picked_trade.strike)
    stop_prem, target_prem = exit_thresholds(
        premium.entry_premium,
        rules.stop_loss.premium_change(premium.entry_premium),
        rules.take_profit.premium_change(premium.entry_premium),
        rules.max_exit_points,
    )
    spot_str = str(picked_trade.spot)
    for row in rows_out:
        if row["btc_spot"] is None:
            row["btc_spot"] = spot_str
        row_spot = Decimal(row["btc_spot"])
        row_sl_prem = Decimal(row["sl_premium"])
        row_sl_low = max(Decimal(0), strike_val - row_sl_prem).quantize(Decimal("0.01"))
        row_sl_high = (strike_val + row_sl_prem).quantize(Decimal("0.01"))
        row["sl_lower_spot"] = str(row_sl_low)
        row["sl_upper_spot"] = str(row_sl_high)
        row["sl_spot"] = (
            row["btc_spot"]
            if row["status"] in ("stop_loss", "trailing_stop_loss", "breakeven_stop")
            else str(row_sl_low if row_spot < strike_val else row_sl_high)
        )
    if rows_out:
        final = rows_out[-1]
        final["call_price"] = str(premium.call_exit)
        final["put_price"] = str(premium.put_exit)
        final["combined_price"] = str(premium.call_exit + premium.put_exit)
        final["gross_pnl_inr"] = inr_str(premium.pnl_points)
        final["return_pct"] = pct_str(premium.pnl_points, premium.entry_premium)
        final["commission_inr"] = inr_str(commission_pts)
        if has_costs:
            final["net_pnl_inr"] = inr_str(net_pts)
            final["net_return_pct"] = pct_str(net_pts, premium.entry_premium)

    exit_spot_val = picked_trade.spot_at_exit or (
        Decimal(rows_out[-1]["btc_spot"]) if rows_out else picked_trade.spot
    )
    trailing_mode = "peak" if rules.trailing_sl_enabled else "none"
    return {
        "date": target_date.isoformat(),
        "entry_ist": fill_clock(opened),
        "exit_ist": fill_clock(exit_dt),
        "strike": format(strike_val.normalize(), "f"),
        "spot_at_entry": str(picked_trade.spot),
        "spot_at_exit": str(exit_spot_val),
        "sl_lower_spot": str(max(Decimal(0), strike_val - stop_prem).quantize(Decimal("0.01"))),
        "sl_upper_spot": str((strike_val + stop_prem).quantize(Decimal("0.01"))),
        "initial_sl_premium": str(stop_prem),
        "tp_target_premium": str(target_prem),
        "protected_sl_premium": str(premium.protected_sl_premium) if premium.protected_sl_premium is not None else None,
        "tp_enabled_at_exit": premium.tp_enabled_at_exit,
        "call_symbol": picked_trade.call_symbol,
        "put_symbol": picked_trade.put_symbol,
        "call_entry": str(premium.call_entry),
        "put_entry": str(premium.put_entry),
        "combined_entry": str(premium.entry_premium),
        "call_exit": str(premium.call_exit),
        "put_exit": str(premium.put_exit),
        "combined_exit": str(premium.call_exit + premium.put_exit),
        "exit_reason": premium.reason,
        "data_source": getattr(picked_trade, "data_source", "ticks"),
        "holding_minutes": int((premium.exit_at - opened.timestamp()) // 60),
        "gross_pnl_inr": inr_str(premium.pnl_points),
        "net_pnl_inr": inr_str(net_pts) if has_costs else None,
        "commission_inr": inr_str(commission_pts),
        "commission_fee_bps": str(commission_fee_bps),
        "return_pct": pct_str(premium.pnl_points, premium.entry_premium),
        "inr_per_usd": str(INR_PER_USD),
        "has_costs": has_costs,
        "trailing_mode": trailing_mode,
        "interval_minutes": interval_seconds // 60,
        "intervals": rows_out,
    }
