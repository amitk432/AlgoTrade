"""Deterministic event-driven backtester for a linear perpetual, replaying 1-minute candles.

Fidelity tier: `candles_1m` — the only historical data that exists for XAUTUSD (no historical ticks/quotes).
Every result carries this tag and the assumptions below; nothing here claims exchange fill parity.

Event order for each 1m candle opening at T (all decisions use only data available before they happen):
  1. Signal bars that ended at or before T are evaluated -> intents (enter/exit) with exec time = end + latency.
  2. Pending orders whose exec time falls in [T-wait, T+60) fill at this candle's OPEN, moved against us by
     half-spread + slippage ticks. Intra-minute timing is unknown, so the open is the approximation; if the
     minute has no trades the order waits for the next traded minute (max 5 min), else it is dropped (logged).
  3. Protective exits on the candle's range, conservatively:
       - a gap through the stop fills at the open (worse than the stop);
       - stop and target both inside the range -> stop first (counted as `ambiguous`);
       - stop = market on trigger: stop price - slippage; target = limit: fills only if price traded at least
         one tick THROUGH it (a touch is not a fill);
       - isolated-margin liquidation is checked on the MARK candle and books the whole margin as lost
         (approximate: the exchange's exact liquidation engine is not public).
  4. Funding (estimated): FUNDING:<symbol> candle value is the rate in % per funding interval. The live WS
     `funding_rate` message (observed 2026-12-04) carries funding_interval=14400 s and funding_rate_8h = 2 x rate,
     so the interval is 4h. Accrued continuously per minute held on mark notional (the exchange settles discretely
     at 4h boundaries); long pays when positive. Labelled `estimated`.
  5. Trailing stop / breakeven updates from this candle's extremes take effect from the NEXT candle.
No same-bar reversal: an exit signal while a position is open only exits; a new entry needs a later bar.
Accounting is Decimal; fees are taker fees (+GST) on every fill, including targets (conservative).
"""

from __future__ import annotations

import bisect
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import ROUND_FLOOR, Decimal
from typing import Protocol

from app.gold import indicators as ind
from app.gold.bars import Bar, aggregate, asof_index
from app.gold.instruments import InstrumentSpec
from app.gold.strategy import Level, StrategySpec, compute_signals

ENGINE_VERSION = "gold-engine/2"  # 2: funding interval 4h (was 8h)
FIDELITY = "candles_1m"
MAX_ORDER_WAIT_S = 300
FUNDING_INTERVAL_MIN = 240  # observed funding_interval 14400 s
D0 = Decimal(0)


@dataclass
class Trade:
    direction: int  # +1 long / -1 short
    qty: int
    entry_time: int
    entry_price: Decimal
    exit_time: int = 0
    exit_price: Decimal = D0
    gross: Decimal = D0
    fees: Decimal = D0
    funding: Decimal = D0
    reason: str = ""
    mae: float = 0.0  # worst adverse excursion in USD during the trade
    mfe: float = 0.0
    bars_held: int = 0
    ambiguous: bool = False
    stop_price: Decimal | None = None
    target_price: Decimal | None = None

    @property
    def net(self) -> Decimal:
        return self.gross - self.fees - self.funding

    def to_json(self) -> dict:
        return {
            "direction": "long" if self.direction > 0 else "short", "qty": self.qty,
            "entry_time": self.entry_time, "entry_price": str(self.entry_price),
            "exit_time": self.exit_time, "exit_price": str(self.exit_price),
            "gross_usd": float(self.gross), "fees_usd": float(self.fees), "funding_usd": float(self.funding),
            "net_usd": float(self.net), "reason": self.reason, "mae_usd": round(self.mae, 4),
            "mfe_usd": round(self.mfe, 4), "bars_held": self.bars_held, "ambiguous": self.ambiguous,
            "stop_price": float(self.stop_price) if self.stop_price is not None else None,
            "target_price": float(self.target_price) if self.target_price is not None else None,
        }


@dataclass
class BacktestResult:
    spec_hash: str
    instrument_version: str
    start: int
    end: int
    trades: list[Trade] = field(default_factory=list)
    daily_equity: list[tuple[str, float]] = field(default_factory=list)
    equity_curve: list[tuple[int, float]] = field(default_factory=list)  # hourly samples
    skips: dict[str, int] = field(default_factory=dict)
    funding_unknown_minutes: int = 0
    ambiguous: int = 0
    liquidations: int = 0
    final_equity: float = 0.0
    capital: float = 0.0
    exposure_minutes: int = 0
    total_minutes: int = 0
    fidelity: str = FIDELITY
    engine: str = ENGINE_VERSION
    warnings: list[str] = field(default_factory=list)

    def skip(self, reason: str) -> None:
        self.skips[reason] = self.skips.get(reason, 0) + 1


@dataclass
class _Order:
    action: str  # "enter" / "exit"
    direction: int
    exec_time: int
    reason: str
    bar_index: int


def _ticks(spec: InstrumentSpec, n: float) -> Decimal:
    return spec.tick_size * Decimal(str(n))


def _round_tick(price: Decimal, tick: Decimal) -> Decimal:
    return (price / tick).to_integral_value() * tick


def _distance(level: Level, entry: float, atr_val: float | None) -> float | None:
    if level.kind == "none":
        return None
    if level.kind == "percent":
        return entry * level.value / 100
    if level.kind == "points":
        return level.value
    return None if atr_val is None else atr_val * level.value


class MarkLookup(Protocol):
    def get(self, stamp: int, /) -> tuple | None: ...


def run_backtest(
    spec: StrategySpec,
    inst: InstrumentSpec,
    trade_1m: Iterable[tuple],
    mark_1m: MarkLookup | None,
    funding_1m: Iterable[tuple] | None,
    start: int,
    end: int,
    *, progress=None,
) -> BacktestResult:
    """trade_1m may begin before `start` (indicator warmup); no order is placed before `start`.
    mark_1m: time_s -> (open, high, low, close); funding_1m: time-ordered (time_s, ..., close=rate%) rows."""
    res = BacktestResult(spec.hash, inst.version, start, end, capital=spec.capital_usd)
    cv, tick = inst.contract_value, inst.tick_size
    fee_rate = inst.fee_rate(taker=True) * Decimal(str(spec.costs.fee_multiplier))
    adverse = _ticks(inst, spec.costs.half_spread_ticks + spec.costs.slippage_ticks)
    slip = _ticks(inst, spec.costs.slippage_ticks)
    mm = inst.maintenance_margin_pct / 100
    lev = Decimal(str(spec.leverage))

    bars = aggregate(trade_1m, spec.signal_tf_min)
    sig = compute_signals(spec, bars)
    highs, lows, closes = [b.high for b in bars], [b.low for b in bars], [b.close for b in bars]
    atr_s = ind.atr(highs, lows, closes, spec.atr_len)
    adx_s = ind.adx(highs, lows, closes, 14)[2] if spec.adx_min is not None else None
    conf_bars: list[Bar] = []
    conf_ema: list = []
    if spec.confirm_tf_min:
        conf_bars = aggregate(trade_1m, spec.confirm_tf_min)
        conf_ema = ind.ema([b.close for b in conf_bars], spec.confirm_ema)
    bar_ends = [b.end for b in bars]
    decisions = [(b.end, i) for i, b in enumerate(bars) if start <= b.end < end]
    di = 0
    funding = iter(funding_1m or ())
    next_rate = next(funding, None)
    current_rate = None

    cash = Decimal(str(spec.capital_usd))
    pos: Trade | None = None
    stop_px = target_px = None
    risk_dist = None
    peak_fav = 0.0
    orders: list[_Order] = []
    last_exit_bar = -10**9
    last_close = None
    day = None
    hour = None
    trades_1m = (c for c in trade_1m if start <= c[0] < end)
    last_stamp = start
    res.total_minutes = (end - start) // 60

    def equity(price: float | None) -> float:
        e = float(cash)
        if pos is not None and price is not None:
            e += pos.direction * pos.qty * float(cv) * (price - float(pos.entry_price))
        return e

    def close_pos(t: int, price: Decimal, reason: str):
        nonlocal cash, pos, stop_px, target_px, last_exit_bar
        assert pos is not None
        fee = pos.qty * cv * price * fee_rate
        gross = pos.direction * pos.qty * cv * (price - pos.entry_price)
        cash += gross - fee
        pos.exit_time, pos.exit_price, pos.gross, pos.reason = t, price, gross, reason
        pos.stop_price, pos.target_price = stop_px, target_px
        pos.fees += fee
        res.trades.append(pos)
        pos = None
        stop_px = target_px = None
        last_exit_bar = bisect.bisect_right(bar_ends, t) - 1 if bars else 0

    def funding_rate(t: int) -> float | None:
        nonlocal current_rate, next_rate
        while next_rate and next_rate[0] <= t:
            current_rate = next_rate
            next_rate = next(funding, None)
        if current_rate is None or t - current_rate[0] > 2 * FUNDING_INTERVAL_MIN * 60:
            return None
        return current_rate[4]

    minutes = max(1, (end - start) // 60)
    last_percent = -1
    for t, o, h, lo, c, _v in trades_1m:
        if progress:
            elapsed = (t - start) // 60
            percent = elapsed * 100 // minutes
            if percent > last_percent:
                progress({"processed": elapsed, "total": minutes, "unit": "chart minutes"})
                last_percent = percent
        last_stamp = t
        # day / hour sampling of equity (before this candle, using the previous close)
        d = datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%d")
        if d != day:
            if day is not None:
                res.daily_equity.append((day, equity(last_close)))
            day = d
        if t // 3600 != hour:
            hour = t // 3600
            res.equity_curve.append((t, equity(last_close)))

        # 1. decisions from bars finalized at or before t
        while di < len(decisions) and decisions[di][0] <= t:
            dt_, i = decisions[di]
            di += 1
            in_session = spec.session.contains(dt_)
            if pos is not None:
                held = i - bisect.bisect_right(bar_ends, pos.entry_time) + 1
                pos.bars_held = max(held, 0)
                if (pos.direction > 0 and sig.long_exit[i]) or (pos.direction < 0 and sig.short_exit[i]):
                    orders.append(_Order("exit", -pos.direction, dt_ + spec.costs.latency_s, "signal_exit", i))
                elif spec.max_hold_bars and held >= spec.max_hold_bars:
                    orders.append(_Order("exit", -pos.direction, dt_ + spec.costs.latency_s, "max_hold", i))
                elif spec.session.flat_outside and not in_session:
                    orders.append(_Order("exit", -pos.direction, dt_ + spec.costs.latency_s, "session_end", i))
                continue
            if orders or not in_session or i - last_exit_bar <= spec.cooldown_bars:
                continue
            want = 0
            if sig.long_entry[i] and spec.direction in ("long", "both"):
                want = 1
            elif sig.short_entry[i] and spec.direction in ("short", "both"):
                want = -1
            if not want:
                continue
            if adx_s is not None and (adx_s[i] is None or adx_s[i] < spec.adx_min):
                res.skip("adx_filter")
                continue
            if conf_bars:
                k = asof_index(conf_bars, dt_)
                if k < 0 or conf_ema[k] is None:
                    res.skip("confirm_warmup")
                    continue
                trend = 1 if conf_bars[k].close > conf_ema[k] else -1
                if trend != want:
                    res.skip("confirm_filter")
                    continue
            orders.append(_Order("enter", want, dt_ + spec.costs.latency_s, "signal", i))

        # 2. fill pending orders at this candle's open
        for od in list(orders):
            if od.exec_time >= t + 60:
                continue
            orders.remove(od)
            if t - od.exec_time > MAX_ORDER_WAIT_S:
                res.skip("no_liquidity_order_dropped")
                continue
            px = Decimal(str(o)) + (adverse if od.direction > 0 else -adverse)
            if od.action == "exit":
                if pos is not None:
                    close_pos(t, px, od.reason)
                continue
            # entry sizing at the decision bar's information
            i = od.bar_index
            a = atr_s[i] if i < len(atr_s) else None
            entry_f = float(px)
            sdist = _distance(spec.stop, entry_f, a)
            if spec.stop.kind != "none" and (sdist is None or sdist <= 0):
                res.skip("stop_unavailable")
                continue
            eq = Decimal(str(equity(o)))
            if eq <= 0:
                res.skip("no_equity")
                continue
            per_contract_fees = 2 * cv * px * fee_rate
            if spec.sizing.mode == "fixed_contracts":
                qty = int(spec.sizing.value)
            elif spec.sizing.mode == "notional_pct":
                qty = int((eq * Decimal(str(spec.sizing.value)) / 100 / (cv * px)).to_integral_value(ROUND_FLOOR))
            else:
                risk_usd = eq * Decimal(str(spec.sizing.value)) / 100
                per = Decimal(str(sdist)) * cv + per_contract_fees + 2 * adverse * cv
                qty = int((risk_usd / per).to_integral_value(ROUND_FLOOR))
            max_by_lev = int((eq * lev / (cv * px)).to_integral_value(ROUND_FLOOR))
            qty = min(qty, max_by_lev, inst.position_size_limit or qty)
            if qty < 1:
                res.skip("size_below_one_contract")
                continue
            margin = qty * cv * px / lev
            if margin + qty * cv * px * fee_rate > eq:
                res.skip("insufficient_margin")
                continue
            fee = qty * cv * px * fee_rate
            cash -= fee
            pos = Trade(od.direction, qty, t, px, fees=fee)
            stop_px = None if sdist is None else _round_tick(px - od.direction * Decimal(str(sdist)), tick)
            tdist = _distance(spec.target, entry_f, a)
            target_px = None if tdist is None else _round_tick(px + od.direction * Decimal(str(tdist)), tick)
            risk_dist = sdist
            peak_fav = 0.0

        # 3. protective exits on this candle
        if pos is not None:
            dirn = pos.direction
            O, H, L = Decimal(str(o)), Decimal(str(h)), Decimal(str(lo))
            liq = pos.entry_price * (1 - dirn * (1 / lev - mm))
            mk = (mark_1m or {}).get(t)
            mark_lo, mark_hi = (Decimal(str(mk[2])), Decimal(str(mk[1]))) if mk else (L, H)
            stop_hit = stop_px is not None and ((dirn > 0 and L <= stop_px) or (dirn < 0 and H >= stop_px))
            tgt_hit = target_px is not None and (
                (dirn > 0 and H >= target_px + tick) or (dirn < 0 and L <= target_px - tick)
            )
            liq_hit = (dirn > 0 and mark_lo <= liq) or (dirn < 0 and mark_hi >= liq)
            stop_first = stop_px is not None and (dirn > 0 and stop_px > liq or dirn < 0 and stop_px < liq)
            if liq_hit and not (stop_hit and stop_first):
                res.liquidations += 1
                close_pos(t, liq, "liquidation")
            elif stop_hit:
                gapped = (dirn > 0 and O <= stop_px) or (dirn < 0 and O >= stop_px)
                fill = O - dirn * slip if gapped else stop_px - dirn * slip
                if tgt_hit:
                    res.ambiguous += 1
                    pos.ambiguous = True
                close_pos(t, fill, "stop_gap" if gapped else "stop")
            elif tgt_hit:
                gapped = (dirn > 0 and O >= target_px) or (dirn < 0 and O <= target_px)
                close_pos(t, O if gapped else target_px, "target")

        # 4. funding + excursions + trailing (effective next candle)
        if pos is not None:
            res.exposure_minutes += 1
            mk = (mark_1m or {}).get(t)
            mark_close = mk[3] if mk else c
            notional = pos.qty * float(cv) * mark_close
            if spec.costs.funding == "estimated":
                rate = funding_rate(t)
                if rate is None:
                    res.funding_unknown_minutes += 1
                else:
                    pay = pos.direction * notional * rate / 100 / FUNDING_INTERVAL_MIN * spec.costs.funding_multiplier
                    pos.funding += Decimal(str(pay))
                    cash -= Decimal(str(pay))
            ep = float(pos.entry_price)
            fav = (h - ep) if pos.direction > 0 else (ep - lo)
            adv = (lo - ep) if pos.direction > 0 else (ep - h)
            unit = pos.qty * float(cv)
            pos.mfe = max(pos.mfe, fav * unit)
            pos.mae = min(pos.mae, adv * unit)
            peak_fav = max(peak_fav, fav)
            if risk_dist and spec.breakeven_r and peak_fav >= spec.breakeven_r * risk_dist:
                costs = float(2 * pos.entry_price * fee_rate + 2 * adverse)
                be = _round_tick(pos.entry_price + pos.direction * Decimal(str(costs)), tick)
                if stop_px is None or (pos.direction > 0 and be > stop_px) or (pos.direction < 0 and be < stop_px):
                    stop_px = be
            if spec.trailing.kind != "none":
                act = spec.trailing.activate_r * (risk_dist or 0)
                if peak_fav >= act:
                    i = bisect.bisect_right(bar_ends, t) - 1
                    tdist = _distance(spec.trailing, ep, atr_s[i] if 0 <= i < len(atr_s) else None)
                    if tdist:
                        extreme = ep + pos.direction * peak_fav
                        trail = _round_tick(Decimal(str(extreme - pos.direction * tdist)), tick)
                        if stop_px is None or (pos.direction > 0 and trail > stop_px) or (
                            pos.direction < 0 and trail < stop_px
                        ):
                            stop_px = trail  # monotone: only ever tightens
        last_close = c

    # end of window: close any open position at the last close with exit costs (reported as end_of_data)
    if pos is not None and last_close is not None:
        px = Decimal(str(last_close)) - pos.direction * adverse
        close_pos(last_stamp + 60, px, "end_of_data")
    if day is not None:
        res.daily_equity.append((day, equity(last_close)))
    res.final_equity = float(cash)
    if res.funding_unknown_minutes:
        res.warnings.append(f"funding unknown for {res.funding_unknown_minutes} position-minutes (accrued as 0)")
    return res

