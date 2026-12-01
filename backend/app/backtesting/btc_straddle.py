from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from itertools import groupby
from math import sqrt

from app.backtesting.portfolio import Portfolio
from app.backtesting.reports import percentages
from app.core.exceptions import InsufficientHistory
from app.services import option_ticks
from app.strategies import btc_atm_straddle as strategy
from app.strategies.btc_atm_straddle import BTC_PER_LOT, straddle_cost_points

INR_PER_USD = Decimal(85)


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
    if option_ticks.use_deribit(store, expiry_day) or option_ticks.has_candles(store):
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
        has_deribit = option_ticks.has_deribit(store)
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


async def find_trade(expiry_day, entry, exit_at, rules, *, store, data_end, covered_buckets=None):
    start = option_ticks.utc_time(entry)
    end = option_ticks.utc_time(exit_at)
    if data_end is None or start >= data_end:
        return None
    is_deribit = option_ticks.use_deribit(store, expiry_day)
    has_candles = option_ticks.has_candles(store)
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
        call_entry, put_entry, exit_at, quotes, rules, spot=spot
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
    return StraddleTrade(
        spot, strike, call, put, premium, data_source=source, spot_source=spot_source
    )


def premium_imbalanced(call, put):
    higher = max(call, put)
    return higher > 0 and higher >= 3 * min(call, put)


def find_rebalanced_trades(expiry_day, entry, exit_at, rules, *, store, data_end):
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
            call_entry, put_entry, exit_at, quotes(call, put), rules, roll_when=roll_when, spot=spot
        )
        if premium is None:
            # Omit sessions with an open position lacking a valid closing quote.
            return []
        completed.append(
            StraddleTrade(
                spot, strike, call, put, premium,
                start.replace(tzinfo=UTC).astimezone(strategy.IST),
                data_source="hybrid" if has_candles and candle_rows else entry_source,
                spot_source=spot_source,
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
    excluded_dates=frozenset(), rebalance_on_imbalance=False, cutoff=None,
):
    with closing(option_ticks.connect(archive_root)) as store:
        data_end = option_ticks.replay_end(store, cutoff=cutoff)
        has_deribit = option_ticks.has_deribit(store)
        covered_buckets = None
        if data_end is not None and option_ticks.has_candles(store):
            span_start = datetime.combine(start, clock, strategy.IST) - option_ticks.FRESHNESS
            covered_buckets = option_ticks.covered_tick_buckets(
                store,
                option_ticks.utc_time(span_start.timestamp()),
                data_end,
            )
        for offset in range((end - start).days + 1):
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
    initial_capital_usd=Decimal(100),
    excluded_dates=frozenset(),
    rebalance_on_imbalance=False,
    fee_bps=Decimal(0),
    slippage_points=Decimal(0),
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
    net_profit = net_loss = net_peak = net_drawdown = total_costs = Decimal(0)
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
        trade_row = {
            "date": entry.date().isoformat(),
            "exit_reason": premium.reason,
            "strike": format(Decimal(trade.strike).normalize(), "f"),
            "spot_at_entry": str(trade.spot),
            "cumulative_pnl_inr": inr(profit - loss),
            "holding_minutes": int((premium.exit_at - opened.timestamp()) // 60),
            **legs,
            "combined_entry_price_usd": str(premium.entry_premium),
            "gross_pnl_inr": inr(premium.pnl_points),
            "return_pct": return_pct(premium.pnl_points, premium.entry_premium),
        }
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
    excluded_dates=frozenset(), cutoff=None,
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
                data_end,
            )
        kwargs = {"covered_buckets": covered_buckets} if covered_buckets is not None else {}
        for day, entry, exit_at in sessions:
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
