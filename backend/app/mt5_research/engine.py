"""Deterministic bid-chart candle simulation for a linear USD CFD assumption."""

import itertools
import statistics
from datetime import UTC, datetime, time
from decimal import Decimal
from typing import Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .catalog import SECONDS


def D(value):
    return Decimal(str(value))


class RunConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    dataset_id: UUID
    start: int = Field(ge=0, le=4102444800)
    end: int = Field(ge=0, le=4102444800)
    display_timezone: Literal["UTC", "Asia/Kolkata"] = "Asia/Kolkata"
    strategy: Literal["hold", "ema_cross", "three_candle"]
    timeframe: Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"] | None = None
    entry_ticks: int = Field(default=1, ge=1, le=10000)
    reward_r: Decimal = Field(default=D(2), gt=0, le=100)
    trail_r: Decimal | None = Field(default=None, gt=0, le=100)
    disable_tp_on_trailing: bool = False
    ema_period: int | None = Field(default=None, ge=2, le=500)
    rsi_period: int | None = Field(default=None, ge=2, le=500)
    fast: int = Field(default=10, ge=2, le=1000)
    slow: int = Field(default=30, ge=3, le=2000)
    balance: Decimal = Field(gt=0, le=100000000)
    lots: Decimal = Field(gt=0, le=10000)
    spread: Decimal = Field(ge=0, le=100000)
    spread_mode: Literal["fixed", "prior_bar"] = "fixed"
    direction: Literal["both", "long", "short"] = "both"
    slippage: Decimal = Field(ge=0, le=100000)
    commission: Decimal = Field(ge=0, le=100000)
    swap_long: Decimal = Field(ge=-100000, le=100000)
    swap_short: Decimal = Field(ge=-100000, le=100000)
    rollover_timezone: str = Field(max_length=64)
    rollover_time: time
    triple_day: int = Field(ge=0, le=4)
    leverage: Decimal = Field(ge=1, le=1000)
    margin_rate: Decimal = Field(gt=0, le=100)
    stop: Decimal | None = Field(default=None, gt=0, le=1000000)
    target: Decimal | None = Field(default=None, gt=0, le=1000000)
    strict: bool = True

    @model_validator(mode="after")
    def check(self):
        if self.strategy == "three_candle":
            if self.target is not None:
                raise ValueError("Use reward_r for the breakout target")
            if self.disable_tp_on_trailing and (
                not self.trail_r or self.trail_r >= self.reward_r
            ):
                raise ValueError(
                    "Trailing must activate before the target to cancel it"
                )
        if self.start >= self.end or self.fast >= self.slow:
            raise ValueError("Invalid interval or EMA periods")
        try:
            ZoneInfo(self.rollover_timezone)
        except Exception as exc:
            raise ValueError("Invalid rollover timezone") from exc
        if self.rollover_time.tzinfo is not None:
            raise ValueError("Rollover time must be local")
        return self


def validate_contract(manifest, config):
    spec = manifest["spec"]
    # CFDLEVERAGE uses notional/leverage; other MT5 modes need different margin formulas.
    if (
        spec["calc_mode"] not in ("CFDLEVERAGE", "CFD")
        or spec["chart_mode"] != 0
        or spec["profit_currency"] != "USD"
        or spec["margin_currency"] != "USD"
    ):
        raise ValueError("Unsupported calculation mode, chart basis or currency")
    point, contract = D(spec["point"]), D(spec["contract_size"])
    minimum, maximum, step = map(
        D, (spec["volume_min"], spec["volume_max"], spec["volume_step"])
    )
    if not all(
        v.is_finite() and v > 0 for v in (point, contract, minimum, maximum, step)
    ):
        raise ValueError("Invalid contract specification")
    directional_limit = D(spec.get("volume_limit") or 0)
    if not directional_limit.is_finite() or directional_limit < 0:
        raise ValueError("Invalid directional volume limit")
    if (
        not minimum <= config.lots <= maximum
        or (config.lots - minimum) % step
        or (directional_limit and config.lots > directional_limit)
    ):
        raise ValueError("Invalid volume step or bounds")
    if spec["calc_mode"] == "CFD" and config.leverage != 1:
        raise ValueError(
            "Non-leveraged CFD requires leverage 1 and explicit margin rate"
        )
    return point, contract


def replay_interval(manifest, config):
    native = SECONDS[manifest["timeframe"]]
    interval = SECONDS[config.timeframe] if config.timeframe else native
    if interval != native and (config.strategy != "three_candle" or interval % native):
        raise ValueError("Select the native interval or a whole multiple of it")
    return interval


def aggregate(rows, native, seconds):
    """Only complete, contiguous UTC buckets. Preserve last completed spread."""
    if native == seconds:
        return rows
    output = []
    for bucket, group in itertools.groupby(
        rows, key=lambda row: row[0] // seconds * seconds
    ):
        bars = list(group)
        if len(bars) != seconds // native or any(
            bar[0] != bucket + i * native for i, bar in enumerate(bars)
        ):
            continue
        output.append(
            (
                bucket,
                bars[0][1],
                max(b[2] for b in bars),
                min(b[3] for b in bars),
                bars[-1][4],
                0,
                bars[-1][6] if len(bars[-1]) > 6 else 0,
            )
        )
    return output


class Confirmation:
    """Incremental EMA and Wilder RSI. Only closed bars enter this state."""

    def __init__(self, config):
        self.config = config
        self.count = 0
        self.gain = self.loss = self.ema = self.last = D(0)

    def add(self, close):
        self.count += 1
        ema, rsi = self.config.ema_period, self.config.rsi_period
        if ema:
            self.ema = (
                close
                if self.count == 1
                else self.ema + (close - self.ema) * 2 / (ema + 1)
            )
        if rsi and self.count > 1:
            delta = close - self.last
            n = min(self.count - 1, rsi)
            self.gain += (max(delta, 0) - self.gain) / n
            self.loss += (max(-delta, 0) - self.loss) / n
        self.last = close

    def allows(self, side):
        ema, rsi = self.config.ema_period, self.config.rsi_period
        return (
            not ema or (self.count >= ema and side * (self.last - self.ema) > 0)
        ) and (not rsi or (self.count > rsi and side * (self.gain - self.loss) > 0))


def breakout(older, previous, row, buffer, indicators, direction):
    high, low = map(D, previous[2:4])
    if not low <= D(row[1]) <= high:
        return []
    signals = []
    for side, label, level, opposite, column in (
        (1, "long", high, low, 2),
        (-1, "short", low, high, 3),
    ):
        trigger = level + side * buffer
        if (
            direction in ("both", label)
            and side * (level - D(older[column])) > 0
            and side * (D(row[column]) - trigger) >= 0
            and indicators.allows(side)
        ):
            signals.append((side, trigger, opposite))
    return signals


def simulate(rows, manifest, config, *, progress=None):
    spec = manifest["spec"]
    point, contract = validate_contract(manifest, config)
    native = SECONDS[manifest["timeframe"]]
    seconds = replay_interval(manifest, config)
    three = config.strategy == "three_candle"
    rows = aggregate(rows, native, seconds)
    tick = D(spec.get("tick_size") or point) if three else point
    if not tick.is_finite() or tick <= 0:
        raise ValueError("Invalid tick size")
    if three and len(rows) < max(
        3, (config.ema_period or 0) + 1, (config.rsi_period or 0) + 2
    ):
        raise ValueError("Insufficient complete candles for the setup and indicators")
    indicators = Confirmation(config)
    trailing = False
    stop = target = risk = initial_stop = initial_target = None
    if not rows or rows[0][0] < config.start or rows[-1][0] + seconds > config.end:
        raise ValueError("Bars outside requested closed interval")
    gaps = sum(b[0] - a[0] != seconds for a, b in itertools.pairwise(rows))
    partial = bool(
        gaps or rows[0][0] != config.start or rows[-1][0] + seconds != config.end
    )
    if config.strict and partial:
        raise ValueError(
            "Incomplete requested history; unknown gaps are not market closures"
        )
    if config.strategy == "ema_cross" and len(rows) <= config.slow:
        raise ValueError("Insufficient EMA warmup")
    size, spread, slip = (
        config.lots * contract,
        config.spread * point,
        config.slippage * point,
    )
    fee = config.commission * config.lots
    cash = peak = config.balance
    drawdown = D(0)
    trades, equity, daily = [], [[rows[0][0], float(config.balance)]], {}
    spread_paid = slippage_paid = D(0)
    position = None
    pending = 1 if config.strategy == "hold" else 0
    fast = slow = prior = None
    ambiguous = rejected = 0
    zone = ZoneInfo(config.rollover_timezone)

    def close(price, stamp, reason):
        nonlocal cash, position, spread_paid, slippage_paid
        side, entry, opened, swap = position
        fill = price - side * slip
        if fill <= 0:
            raise ValueError("Modeled execution price must be positive")
        spread_paid += spread * size if side == -1 else D(0)
        slippage_paid += slip * size
        gross = (fill - entry) * size * side
        net = gross - 2 * fee + swap
        cash += gross - fee  # entry fee and rollover booked earlier
        trades.append(
            {
                "symbol": spec["symbol"],
                "side": "long" if side == 1 else "short",
                "lots": float(config.lots),
                "opened": opened,
                "closed": stamp,
                "entry": float(entry),
                "exit": float(fill),
                "gross": float(gross),
                "commission": float(2 * fee),
                "swap": float(swap),
                "net": float(net),
                "reason": reason,
                **(
                    {
                        "initial_stop": float(initial_stop),
                        "initial_target": float(initial_target),
                        "final_stop": float(stop),
                        "trailed": trailing,
                    }
                    if three
                    else {}
                ),
            }
        )
        position = None

    previous_stamp = rows[0][0]
    monthly = {}
    for index, row in enumerate(rows):
        stamp, op, hi, lo, cl = row[:5]
        op, hi, lo, cl = map(D, (op, hi, lo, cl))
        if config.spread_mode == "prior_bar" and index:
            spread = D(rows[index - 1][6]) * point
        # First bar uses explicit fixed spread; thereafter only prior completed bar's spread.

        entry_price = op
        setup_stop = None
        if three:
            if index and stamp - rows[index - 1][0] != seconds:
                indicators = Confirmation(config)
            if not position and indicators.count >= 2:
                signals = breakout(
                    rows[index - 2],
                    rows[index - 1],
                    row,
                    config.entry_ticks * tick,
                    indicators,
                    config.direction,
                )
                if len(signals) == 1:
                    pending, entry_price, setup_stop = signals[0]
                elif signals:
                    ambiguous += 1  # Unknown first side in a two-sided breakout.
            indicators.add(cl)
        if position:
            side, entry, opened, swap = position
            # Enumerate local calendar rollovers between observed bar opens (including gaps).
            start_day = datetime.fromtimestamp(previous_stamp, zone).date()
            end_day = datetime.fromtimestamp(stamp, zone).date()
            for offset in range((end_day - start_day).days + 1):
                day = start_day.fromordinal(start_day.toordinal() + offset)
                rollover = datetime.combine(day, config.rollover_time, zone).timestamp()
                if previous_stamp < rollover <= stamp and day.weekday() < 5:
                    charge = (
                        config.swap_long if side == 1 else config.swap_short
                    ) * config.lots
                    charge *= 3 if day.weekday() == config.triple_day else 1
                    cash += charge
                    swap += charge
            position = side, entry, opened, swap
        previous_stamp = stamp
        if index and stamp - rows[index - 1][0] > seconds:
            pending = 0  # Do not fill stale signals across unknown gaps.
        # Existing protective orders have priority at the observed open.
        if position:
            side, entry, _, _ = position
            quote = op + (spread if side == -1 else 0)
            if stop is not None and side * (quote - stop) <= 0:
                close(quote, stamp, "trailing_stop" if trailing else "stop")
                pending = 0
            elif target is not None and side * (quote - target) >= 0:
                close(target, stamp, "target")
                pending = 0
        if pending and position and position[0] != pending:
            close(op + (spread if position[0] == -1 else 0), stamp, "reversal")
        if (
            pending
            and position is None
            and (
                config.strategy == "hold"
                or config.direction == "both"
                or config.direction == ("long" if pending == 1 else "short")
            )
        ):
            entry = entry_price + (spread if pending == 1 else 0) + pending * slip
            stop = entry - pending * config.stop * point if config.stop else setup_stop
            target = entry + pending * config.target * point if config.target else None
            if three:
                risk = pending * (entry - stop)
                target = entry + pending * risk * config.reward_r
                initial_stop, initial_target, trailing = stop, target, False
            if (
                entry > 0
                and (
                    not three
                    or (
                        risk > 0
                        and stop > 0
                        and target > 0
                        and pending * (entry_price - stop)
                        > (spread if pending == -1 else 0)
                    )
                )
                and cash >= entry * size * config.margin_rate / config.leverage + fee
            ):
                cash -= fee
                spread_paid += spread * size if pending == 1 else D(0)
                slippage_paid += slip * size
                position = pending, entry, stamp, D(0)
            else:
                rejected += 1
        pending = 0
        if position:
            side, entry, opened, swap = position
            offset = spread if side == -1 else D(0)
            start, high, low = op + offset, hi + offset, lo + offset
            hit_stop = stop is not None and (low <= stop if side == 1 else high >= stop)
            hit_target = target is not None and (
                high >= target if side == 1 else low <= target
            )
            best = high if side == 1 else low
            arm = (
                three
                and config.trail_r
                and side * (best - entry) >= risk * config.trail_r
            )
            if hit_stop:
                ambiguous += int(bool(hit_target or arm or (three and opened == stamp)))
                if three and opened == stamp:
                    start = entry_price + offset  # Entry occurred after the open.
                close(
                    min(start, stop) if side == 1 else max(start, stop),
                    stamp,
                    "trailing_stop" if trailing else "stop",
                )
            elif hit_target and not (arm and config.disable_tp_on_trailing):
                close(target, stamp, "target")
            elif arm:
                # A watermark observed inside this bar can tighten only the next bar's stop.
                trailing = True
                candidate = best - side * risk
                if side * (candidate - stop) > 0:
                    stop = candidate
                if config.disable_tp_on_trailing:
                    target = None
        if index == len(rows) - 1 and position:
            close(cl + (spread if position[0] == -1 else 0), stamp + seconds, "end")
        mark = cash
        if position:
            side, entry, _, _ = position
            mark += (cl + (spread if side == -1 else 0) - entry) * size * side
        peak = max(peak, mark)
        drawdown = max(drawdown, (peak - mark) / peak * 100)
        equity.append([stamp + seconds, float(mark)])
        if progress and (index + 1) * 100 // len(rows) > index * 100 // len(rows):
            progress((index + 1) * 100 // len(rows))
        day_key = datetime.fromtimestamp(stamp, UTC).date().isoformat()
        daily[day_key] = float(mark)
        monthly[day_key[:7]] = float(mark)
        if config.strategy != "ema_cross":
            continue
        fast = cl if fast is None else fast + (cl - fast) * 2 / (config.fast + 1)
        slow = cl if slow is None else slow + (cl - slow) * 2 / (config.slow + 1)
        direction = 1 if fast > slow else -1 if fast < slow else 0
        if (
            config.strategy == "ema_cross"
            and index >= config.slow - 1
            and direction
            and direction != prior
        ):
            if config.direction == "both" or config.direction == (
                "long" if direction == 1 else "short"
            ):
                pending = direction
            elif position and position[0] != direction:
                pending = direction  # Close on opposite cross; suppress disallowed entry below.
        prior = direction
    wins = [t["net"] for t in trades if t["net"] > 0]
    losses = [t["net"] for t in trades if t["net"] < 0]
    marks = [float(config.balance), *daily.values()]
    returns = [(b - a) / a for a, b in itertools.pairwise(marks) if a > 0]
    sharpe = (
        statistics.mean(returns) / statistics.stdev(returns) * 252**0.5
        if len(returns) > 1 and statistics.stdev(returns) > 0
        else None
    )
    monthly_returns = []
    previous = float(config.balance)
    for month, mark in monthly.items():
        monthly_returns.append(
            {
                "month": month,
                "return_pct": (mark - previous) / previous * 100
                if previous > 0
                else None,
            }
        )
        previous = mark
    return {
        "monthly_returns": monthly_returns,
        "asset": "mt5",
        "source": manifest.get("source", "synthetic"),
        "symbol": spec["symbol"],
        "timeframe": config.timeframe or manifest["timeframe"],
        **(
            {"candles": [[r[0], *map(float, r[1:5])] for r in rows[-120:]]}
            if three
            else {}
        ),
        "contract_spec": spec,
        "coverage": {"first": rows[0][0], "end_exclusive": rows[-1][0] + seconds},
        "engine_version": "2" if three else "1",
        "dataset_id": str(config.dataset_id),
        "dataset_sha256": manifest["dataset_sha256"],
        "config": config.model_dump(mode="json"),
        "currency": "USD",
        "execution_model": "bar",
        "trades": trades,
        "equity": equity[:: max(1, (len(equity) + 999) // 1000)]
        + ([equity[-1]] if len(equity) > 1000 else []),
        "metrics": {
            "net_pnl": float(cash - config.balance),
            "gross_pnl": sum(t["gross"] for t in trades),
            "return_pct": float((cash - config.balance) / config.balance * 100),
            "max_drawdown_pct": float(drawdown),
            "trade_count": len(trades),
            "win_rate_pct": 100 * len(wins) / len(trades) if trades else None,
            "profit_factor": sum(wins) / abs(sum(losses)) if losses else None,
            "sharpe": sharpe,
        },
        "costs": {
            "commission": sum(t["commission"] for t in trades),
            "swap_signed": sum(t["swap"] for t in trades),
            "spread_estimate": float(spread_paid),
            "slippage_estimate": float(slippage_paid),
        },
        "quality": {
            "partial": partial,
            "gaps": gaps,
            "ambiguous_bars": ambiguous,
            "rejected_entries": rejected,
            "warnings": [
                "Modeled bid/ask and explicit margin rate using current contract spec; no broker stop-out simulation. Swap is assessed at observed bar opens for weekday rollovers, with explicit triple day. Intrabar exits use bar-open timestamps as approximate labels. Sharpe uses observed UTC day closes and 252-day annualization."
            ],
        },
    }
