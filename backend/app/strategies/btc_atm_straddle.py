import re
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, model_validator

KIND = "btc_atm_straddle"
SPOT_SYMBOL = ".DEXBTUSD"
IST = timezone(timedelta(hours=5, minutes=30), "IST")
ENTRY = time(10)
EXPIRY = time(17, 30)
BTC_PER_LOT = Decimal("0.001")
DEFAULT_MAX_EXIT_USD = Decimal(25)


class PremiumThreshold(BaseModel):
    unit: Literal["percent", "points"] = "percent"
    value: Decimal = Field(default=Decimal(50), gt=0, max_digits=12, decimal_places=4)

    def premium_change(self, credit):
        return credit * self.value / 100 if self.unit == "percent" else self.value


class StraddleHours(BaseModel):
    entry_time: time = ENTRY
    exit_time: time | None = None

    @property
    def effective_exit(self):
        return self.exit_time or EXPIRY

    def exit_on(self, day):
        next_day = self.effective_exit <= self.entry_time
        return datetime.combine(
            day + timedelta(days=next_day), self.effective_exit, IST
        )

    @model_validator(mode="after")
    def validate_rules(self):
        for clock in (self.entry_time, self.effective_exit):
            if clock.tzinfo is not None or clock.second or clock.microsecond:
                raise ValueError("Enter times in IST using hours and minutes")
        if self.entry_time < EXPIRY:
            valid = self.entry_time < self.effective_exit <= EXPIRY
        else:
            valid = (
                self.effective_exit > self.entry_time or self.effective_exit <= EXPIRY
            )
        if not valid:
            raise ValueError(
                "Exit time must be after entry and at or before contract expiry at 17:30 IST"
            )
        return self


class StraddleRules(StraddleHours):
    max_exit_points: Decimal | None = Field(default=None, gt=0)
    stop_loss: PremiumThreshold = Field(default_factory=PremiumThreshold)
    take_profit: PremiumThreshold = Field(default_factory=PremiumThreshold)
    breakeven_enabled: bool = False
    breakeven_activation_points: Decimal = Field(default=Decimal(0), ge=0)
    breakeven_activation_pct_of_tp: Decimal | None = Field(default=None, ge=0, le=100)
    breakeven_activation_pct_of_sl: Decimal | None = Field(default=None, ge=0, le=100)
    breakeven_buffer_points: Decimal = Field(default=Decimal(0), ge=0)
    trailing_sl_enabled: bool = False
    trailing_activation_points: Decimal = Field(default=Decimal(0), ge=0)
    trailing_activation_pct_of_tp: Decimal | None = Field(default=None, ge=0, le=100)
    trailing_activation_pct_of_sl: Decimal | None = Field(default=None, ge=0, le=100)
    trailing_offset_points: Decimal = Field(default=Decimal(0), ge=0)
    trailing_offset_pct_of_peak: Decimal | None = Field(default=None, gt=0, le=100)
    trailing_offset_pct_of_sl: Decimal | None = Field(default=None, gt=0, le=100)
    trailing_step_reduce_pct_of_sl: Decimal | None = Field(default=None, gt=0, le=100)
    trailing_step_interval_pct_of_tp: Decimal | None = Field(default=None, gt=0, le=100)
    fee_bps: Decimal = Field(default=Decimal(0), ge=0)
    slippage_points: Decimal = Field(default=Decimal(0), ge=0)

    @model_validator(mode="after")
    def validate_thresholds(self):
        if self.take_profit.unit == "percent" and self.take_profit.value > 100:
            raise ValueError("Take profit cannot exceed 100% of the entry premium")
        return self


DEFAULT_RULES = StraddleRules()


@dataclass(frozen=True)
class PremiumTrade:
    call_entry: Decimal
    put_entry: Decimal
    call_exit: Decimal
    put_exit: Decimal
    exit_at: int | float
    reason: str
    peak_pnl_points: Decimal
    trough_pnl_points: Decimal
    max_drawdown_points: Decimal
    call_exit_mark: Decimal | None = None
    put_exit_mark: Decimal | None = None

    @property
    def entry_premium(self):
        return self.call_entry + self.put_entry

    @property
    def exit_premium(self):
        return self.call_exit + self.put_exit

    @property
    def pnl_points(self):
        return self.entry_premium - self.exit_premium

    @property
    def return_fraction(self):
        return float(self.pnl_points / self.entry_premium)


def parse_entry_time(value):
    meridiem = re.fullmatch(
        r"(\d{1,2})(?::(\d{2})?)?\s*([ap]m)", value.strip(), re.IGNORECASE
    )
    try:
        if meridiem:
            hour, minute, period = meridiem.groups()
            if not 1 <= int(hour) <= 12:
                raise ValueError
            return time(
                int(hour) % 12 + 12 * (period.lower() == "pm"), int(minute or 0)
            )
        return datetime.strptime(value.strip(), "%H:%M").time()
    except ValueError:
        raise ValueError(
            "Use an IST entry time such as 10:am, 10:pm or 22:00"
        ) from None


def atm_strike(strikes, spot):
    listed = sorted(strikes)
    if not listed:
        return None
    if len(listed) == 1:
        return listed[0] if spot == listed[0] else None
    if spot < listed[0] - (listed[1] - listed[0]) / 2:
        return None
    if spot > listed[-1] + (listed[-1] - listed[-2]) / 2:
        return None
    return min(listed, key=lambda strike: (abs(strike - spot), strike))


def exit_limit_points(lot_size, max_exit_usd):
    return None if max_exit_usd is None else max_exit_usd / (lot_size * BTC_PER_LOT)


def straddle_cost_points(
    spot: Decimal,
    call_entry: Decimal,
    put_entry: Decimal,
    call_exit: Decimal,
    put_exit: Decimal,
    fee_bps: Decimal = Decimal(0),
    slippage_points: Decimal = Decimal(0),
) -> Decimal:
    """Estimate round-trip trading fees (bps of spot notional capped at 10% of leg premium) plus slippage points."""
    fees = Decimal(0)
    if fee_bps > 0 and spot > 0:
        cap_rate = Decimal("0.10")
        notional_fee = spot * fee_bps / Decimal(10_000)
        for price in (call_entry, put_entry, call_exit, put_exit):
            if price > 0:
                fees += min(notional_fee, price * cap_rate)
    return fees + max(slippage_points, Decimal(0))


def exit_thresholds(credit, stop_loss, take_profit, limit):
    if limit is not None:
        stop_loss, take_profit = min(stop_loss, limit), min(take_profit, limit)
    return credit + stop_loss, credit - take_profit


def sessions(start, end, rules=DEFAULT_RULES, *, weekdays=range(7)):
    first = datetime.fromtimestamp(start, IST).date()
    last = datetime.fromtimestamp(end, IST).date()
    for offset in range((last - first).days + 1):
        day = first + timedelta(days=offset)
        if day.weekday() not in weekdays:
            continue
        entry = int(datetime.combine(day, rules.entry_time, IST).timestamp())
        exit_at = int(rules.exit_on(day).timestamp())
        if start <= entry and exit_at <= end:
            expiry_day = day + timedelta(days=rules.entry_time >= EXPIRY)
            yield expiry_day, entry, exit_at


def short_trade(entry, exit_at, calls, puts, rules=DEFAULT_RULES):
    if entry not in calls or entry not in puts:
        return None
    call_entry, put_entry = calls[entry][0], puts[entry][0]

    def quotes():
        for minute in range(entry, exit_at, 60):
            if minute not in calls or minute not in puts:
                return
            yield minute + 60, calls[minute][1], puts[minute][1]

    return short_trade_on_quotes(call_entry, put_entry, exit_at, quotes(), rules)


def short_trade_on_quotes(
    call_entry,
    put_entry,
    exit_at,
    quotes,
    rules,
    *,
    roll_when=None,
    spot: Decimal = Decimal(0),
    on_quote=None,
):
    return next(
        trades_at_exits(
            call_entry,
            put_entry,
            {exit_at},
            quotes,
            rules,
            roll_when=roll_when,
            spot=spot,
            on_quote=on_quote,
        ),
        None,
    )


def trades_at_exits(
    call_entry,
    put_entry,
    exit_times,
    quotes,
    rules,
    *,
    roll_when=None,
    spot: Decimal = Decimal(0),
    on_quote=None,
):
    credit = call_entry + put_entry
    if credit <= 0:
        return None

    stop, target = exit_thresholds(
        credit,
        rules.stop_loss.premium_change(credit),
        rules.take_profit.premium_change(credit),
        rules.max_exit_points,
    )
    sl_points = (stop - credit) if stop is not None else Decimal(0)
    tp_points = (credit - target) if target is not None else Decimal(0)
    if rules.breakeven_activation_pct_of_tp is not None and tp_points > 0:
        be_activation_pts = tp_points * rules.breakeven_activation_pct_of_tp / Decimal(100)
    elif rules.breakeven_activation_pct_of_sl is not None and sl_points > 0:
        be_activation_pts = sl_points * rules.breakeven_activation_pct_of_sl / Decimal(100)
    else:
        be_activation_pts = rules.breakeven_activation_points
    if rules.trailing_activation_pct_of_tp is not None and tp_points > 0:
        trail_activation_pts = tp_points * rules.trailing_activation_pct_of_tp / Decimal(100)
    elif rules.trailing_activation_pct_of_sl is not None and sl_points > 0:
        trail_activation_pts = sl_points * rules.trailing_activation_pct_of_sl / Decimal(100)
    else:
        trail_activation_pts = rules.trailing_activation_points
    peak = trough = max_drawdown = Decimal(0)
    locked_floor: Decimal | None = None
    best_trail_step = 0
    for stamp, call_exit, put_exit in quotes:
        premium = call_exit + put_exit
        raw_pnl = credit - premium
        peak_now = max(peak, raw_pnl)

        be_floor: Decimal | None = None
        trail_floor: Decimal | None = None
        if rules.breakeven_enabled and peak_now >= be_activation_pts:
            cost_pts = (
                straddle_cost_points(
                    spot,
                    call_entry,
                    put_entry,
                    call_exit,
                    put_exit,
                    rules.fee_bps,
                    rules.slippage_points,
                )
                if (rules.fee_bps > 0 or rules.slippage_points > 0) and spot > 0
                else Decimal(0)
            )
            be_floor = cost_pts + rules.breakeven_buffer_points
        if (
            rules.trailing_sl_enabled
            and peak_now >= trail_activation_pts
            and rules.trailing_step_reduce_pct_of_sl is not None
            and rules.trailing_step_reduce_pct_of_sl > 0
            and sl_points > 0
        ):
            if tp_points > 0:
                act_pct = trail_activation_pts * Decimal(100) / tp_points
                interval_pct = (
                    rules.trailing_step_interval_pct_of_tp
                    if rules.trailing_step_interval_pct_of_tp and rules.trailing_step_interval_pct_of_tp > 0
                    else (act_pct if act_pct > 0 else Decimal(20))
                )
                tp_pct_reached = peak_now * Decimal(100) / tp_points
                steps = 1 + int((tp_pct_reached - act_pct) // interval_pct)
            else:
                steps = 1
            best_trail_step = max(best_trail_step, steps)
            reduced_sl_pts = sl_points * (rules.trailing_step_reduce_pct_of_sl / Decimal(100)) * Decimal(best_trail_step)
            trail_floor = -sl_points + reduced_sl_pts
        elif (
            rules.trailing_sl_enabled
            and peak_now >= trail_activation_pts
            and (
                (rules.trailing_offset_pct_of_peak is not None and rules.trailing_offset_pct_of_peak > 0)
                or (rules.trailing_offset_pct_of_sl is not None and rules.trailing_offset_pct_of_sl > 0 and sl_points > 0)
                or rules.trailing_offset_points > 0
            )
        ):
            if rules.trailing_offset_pct_of_peak is not None and rules.trailing_offset_pct_of_peak > 0:
                trail_offset_pts = peak_now * rules.trailing_offset_pct_of_peak / Decimal(100)
            elif rules.trailing_offset_pct_of_sl is not None and rules.trailing_offset_pct_of_sl > 0 and sl_points > 0:
                trail_offset_pts = sl_points * rules.trailing_offset_pct_of_sl / Decimal(100)
            else:
                trail_offset_pts = rules.trailing_offset_points
            trail_floor = peak_now - trail_offset_pts
            best_trail_step = max(best_trail_step, 1)

        candidates = [f for f in (locked_floor, be_floor, trail_floor) if f is not None]
        if candidates:
            locked_floor = max(candidates)
        effective_sl_floor = max(locked_floor, -sl_points) if locked_floor is not None else -sl_points
        sl_premium = max(Decimal(0), credit - effective_sl_floor)

        reason = None
        fill = premium
        if premium >= stop:
            reason = "stop_loss"
            if rules.max_exit_points is not None:
                fill = stop
        elif premium <= target:
            reason = "take_profit"
            if rules.max_exit_points is not None:
                fill = target
        elif locked_floor is not None and raw_pnl <= locked_floor:
            reason = (
                "trailing_stop_loss"
                if (trail_floor is not None and locked_floor == trail_floor)
                else "breakeven_stop"
            )
            fill = max(Decimal(0), credit - locked_floor)
        elif stamp in exit_times:
            reason = "scheduled_exit"
        elif roll_when is not None and roll_when(call_exit, put_exit):
            reason = "premium_imbalance"

        pnl = credit - fill
        peak = max(peak, pnl)
        trough = min(trough, pnl)
        max_drawdown = max(max_drawdown, peak - pnl)
        call_mark, put_mark = call_exit, put_exit
        if reason is not None and fill != premium:
            call_exit = (
                fill * call_mark / premium if premium else fill * call_entry / credit
            )
            put_exit = fill - call_exit
        if on_quote is not None:
            on_quote(
                stamp=stamp,
                call_entry=call_entry,
                put_entry=put_entry,
                call_price=call_exit,
                put_price=put_exit,
                credit=credit,
                raw_pnl=raw_pnl,
                pnl=pnl,
                peak=peak,
                sl_points=sl_points,
                tp_points=tp_points,
                sl_premium=sl_premium,
                effective_sl_floor=effective_sl_floor,
                trail_step=best_trail_step,
                locked_floor=locked_floor,
                be_floor=be_floor,
                trail_floor=trail_floor,
                reason=reason,
                fill=fill,
            )
        if reason is None:
            continue

        yield PremiumTrade(
            call_entry,
            put_entry,
            call_exit,
            put_exit,
            stamp,
            reason,
            peak,
            trough,
            max_drawdown,
            call_mark if fill != premium else None,
            put_mark if fill != premium else None,
        )
        if reason != "scheduled_exit":
            return


def short_return(entry, exit_at, calls, puts, rules=DEFAULT_RULES):
    """Return the completed trade's P&L as a fraction of its entry credit."""
    trade = short_trade(entry, exit_at, calls, puts, rules)
    return None if trade is None else trade.return_fraction
