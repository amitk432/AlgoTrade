from dataclasses import dataclass
from datetime import datetime, timedelta
from decimal import Decimal
from pathlib import Path

from app.backtesting.portfolio import Portfolio
from app.backtesting.reports import percentages
from app.core.exceptions import InsufficientHistory
from app.integrations.delta_exchange.client import fetch
from app.services.option_archive_services import option_marks, same_day_pairs
from app.strategies import btc_atm_straddle as strategy
from app.strategies.btc_atm_straddle import BTC_PER_LOT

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

    def leg_fills(self, entry):
        premium = self.premium_trade
        entry_ist = entry.isoformat(timespec="minutes")
        exit_ist = datetime.fromtimestamp(premium.exit_at, strategy.IST).isoformat(
            timespec="minutes"
        )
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


async def find_trade(
    expiry_day, entry, exit_at, rules, *, archive_root=None, index_fetch=None
):
    pairs = same_day_pairs(expiry_day, entry, exit_at, root=archive_root)
    if not pairs:
        return None

    get_index = fetch if index_fetch is None else index_fetch
    bars = await get_index(
        "history/candles",
        symbol=strategy.SPOT_SYMBOL,
        resolution="1m",
        start=entry,
        end=entry + 60,
    )
    spot = next(
        (Decimal(str(bar["open"])) for bar in bars if int(bar["time"]) == entry),
        None,
    )
    if spot is None or not spot.is_finite() or spot <= 0:
        return None
    strike = strategy.atm_strike(pairs, spot)
    if strike is None:
        return None
    call, put = pairs[strike]
    premium_trade = strategy.short_trade(
        entry,
        exit_at,
        option_marks(call, entry, exit_at, root=archive_root),
        option_marks(put, entry, exit_at, root=archive_root),
        rules,
    )
    if premium_trade is None:
        return None
    return StraddleTrade(
        spot,
        strike,
        Path(call[0]).name.removesuffix(".csv.gz"),
        Path(put[0]).name.removesuffix(".csv.gz"),
        premium_trade,
    )


async def replay_sessions(
    start, end, clock, rules, *, archive_root=None, index_fetch=None
):
    for offset in range((end - start).days + 1):
        day = start + timedelta(days=offset)
        expiry_day = day + timedelta(days=clock >= strategy.EXPIRY)
        entry = datetime.combine(day, clock, strategy.IST)
        expiry = datetime.combine(expiry_day, strategy.EXPIRY, strategy.IST)
        trade = await find_trade(
            expiry_day,
            int(entry.timestamp()),
            int((rules.exit_on(day) if rules.exit_time else expiry).timestamp()),
            rules,
            archive_root=archive_root,
            index_fetch=index_fetch,
        )
        yield entry, expiry, trade


async def summarize_inr(start, end, clock, rules, lot_size):
    btc_quantity = lot_size * BTC_PER_LOT
    inr_per_point = btc_quantity * INR_PER_USD

    def inr(points):
        return str((points * inr_per_point).quantize(Decimal("0.01")))

    def return_pct(points, entry_premium):
        if entry_premium == 0:
            return None
        return str((points * 100 / entry_premium).quantize(Decimal("0.01")))

    profit = loss = peak = drawdown = Decimal(0)
    ce_entries = pe_entries = Decimal(0)
    trades = []
    async for entry, _, trade in replay_sessions(start, end, clock, rules):
        if trade is None:
            continue
        premium = trade.premium_trade
        ce_entries += premium.call_entry
        pe_entries += premium.put_entry
        starting_pnl = profit - loss
        drawdown = max(
            drawdown,
            premium.max_drawdown_points,
            peak - (starting_pnl + premium.trough_pnl_points),
        )
        peak = max(peak, starting_pnl + premium.peak_pnl_points)
        profit += max(premium.pnl_points, 0)
        loss += max(-premium.pnl_points, 0)
        legs = trade.leg_fills(entry)
        for side, opening, closing in (
            ("ce", premium.call_entry, premium.call_exit),
            ("pe", premium.put_entry, premium.put_exit),
        ):
            leg_pnl = opening - closing
            mark = premium.call_exit_mark if side == "ce" else premium.put_exit_mark
            if mark is not None:
                legs[side]["observed_exit_price"] = str(mark)
            legs[side].update(
                gross_pnl_inr=inr(leg_pnl), return_pct=return_pct(leg_pnl, opening)
            )
        trades.append(
            {
                "date": entry.date().isoformat(),
                "exit_reason": premium.reason,
                "strike": str(trade.strike),
                "spot_at_entry": str(trade.spot),
                "cumulative_pnl_inr": inr(profit - loss),
                "holding_minutes": (premium.exit_at - int(entry.timestamp())) // 60,
                **legs,
                "combined_entry_price_usd": str(premium.entry_premium),
                "gross_pnl_inr": inr(premium.pnl_points),
                "return_pct": return_pct(premium.pnl_points, premium.entry_premium),
            }
        )

    if not trades:
        raise InsufficientHistory(
            "No complete BTC ATM straddle trades in the selected date range"
        )

    combined_entries = ce_entries + pe_entries
    return {
        "inr_per_usd": str(INR_PER_USD),
        "gross_pnl_inr": inr(profit - loss),
        "return_pct": return_pct(profit - loss, combined_entries),
        "gross_profit_inr": inr(profit),
        "gross_loss_inr": inr(loss),
        "max_drawdown_inr": inr(drawdown),
        "traded_sessions": len(trades),
        "requested_sessions": (end - start).days + 1,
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


async def simulate(start, end, rules=strategy.DEFAULT_RULES):
    portfolio = Portfolio()
    completed = 0
    sessions = list(strategy.sessions(start, end, rules))
    for day, entry, exit_at in sessions:
        trade = await find_trade(day, entry, exit_at, rules)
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
