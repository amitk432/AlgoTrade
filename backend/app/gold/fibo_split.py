"""Causal split-entry Fibonacci Golden Zone (0.50 + 0.618) backtest engine for Gold perpetuals.

For each finalized signal bar i on `tf_min`, computes swing high/low strictly from the prior `lookback` bars:
  - Uptrend impulse (swing high newer than swing low):
      Leg 1 (half size): buy limit at swing_high - level_1 * span  (default 0.500)
      Leg 2 (half size): buy limit at swing_high - level_2 * span  (default 0.618)
      TP: swing_high  (0.0 Fibo)
      SL: swing_low - sl_buffer_pct * span  (default 0.05 -> below swing low)
  - Downtrend impulse (swing low newer than swing high): mirrored sell setup.

Replay is strictly causal on 1-minute candles (`candles_1m`):
  - Only ONE split setup may be active at a time (up to 2 filled legs belonging to that setup).
  - Unfilled limit legs expire after `pending_expire_bars` signal bars or when SL/TP is hit first.
  - Same-candle SL and TP resolves conservatively to SL first (`ambiguous=True`).
  - Lot sizing computes total contracts so that even if BOTH legs fill and stop out, loss <= risk_pct% of equity
    (plus fees/slippage), capped by `leverage`, then splits 50/50 between Leg 1 and Leg 2.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import ROUND_FLOOR, Decimal

from app.gold import indicators as ind
from app.gold.bars import aggregate
from app.gold.instruments import InstrumentSpec

D0 = Decimal(0)


@dataclass
class SplitTrade:
    direction: int  # +1 long / -1 short
    leg: int  # 1 (level_1 / 50%) or 2 (level_2 / 61.8%)
    tf_min: int
    qty: int
    entry_time: int
    entry_price: Decimal
    exit_time: int = 0
    exit_price: Decimal = D0
    stop_price: Decimal = D0
    target_price: Decimal = D0
    swing_high: float = 0.0
    swing_low: float = 0.0
    gross: Decimal = D0
    fees: Decimal = D0
    reason: str = ""
    ambiguous: bool = False

    @property
    def net(self) -> Decimal:
        return self.gross - self.fees

    def to_json(self) -> dict:
        return {
            "direction": "long" if self.direction > 0 else "short",
            "leg": self.leg,
            "tf_min": self.tf_min,
            "qty": self.qty,
            "entry_time": self.entry_time,
            "entry_price": float(self.entry_price),
            "exit_time": self.exit_time,
            "exit_price": float(self.exit_price),
            "stop_price": float(self.stop_price),
            "target_price": float(self.target_price),
            "swing_high": round(self.swing_high, 4),
            "swing_low": round(self.swing_low, 4),
            "gross_usd": round(float(self.gross), 4),
            "fees_usd": round(float(self.fees), 4),
            "net_usd": round(float(self.net), 4),
            "reason": self.reason,
            "ambiguous": self.ambiguous,
        }


@dataclass
class _PendingLeg:
    leg: int
    price: Decimal
    qty: int
    filled: bool = False
    trade: SplitTrade | None = None


@dataclass
class _Setup:
    direction: int
    swing_high: float
    swing_low: float
    stop_px: Decimal
    target_px: Decimal
    created_bar: int
    legs: list[_PendingLeg] = field(default_factory=list)


def _round_tick(price: Decimal, tick: Decimal) -> Decimal:
    return (price / tick).to_integral_value() * tick


def run_fibo_split(
    inst: InstrumentSpec,
    trade_1m: Iterable[tuple],
    start: int,
    end: int,
    *,
    tf_min: int = 5,
    lookback: int = 50,
    level_1: float = 0.50,
    level_2: float = 0.618,
    sl_buffer_pct: float = 0.05,
    min_swing_pct: float = 0.25,
    direction_mode: str = "both",
    capital_usd: float = 1000.0,
    leverage: float = 10.0,
    risk_pct: float = 1.0,
    pending_expire_bars: int = 12,
    slippage_ticks: float = 1.0,
    fee_multiplier: float = 1.0,
    maker_entry: bool = True,
) -> dict:
    """Run causal split-entry 50/61.8 Fibonacci replay for one timeframe."""
    cv = inst.contract_value
    tick = inst.tick_size
    slip = tick * Decimal(str(slippage_ticks))
    taker_fee = inst.fee_rate(taker=True) * Decimal(str(fee_multiplier))
    entry_fee_rate = (inst.fee_rate(taker=False) if maker_entry else inst.fee_rate(taker=True)) * Decimal(str(fee_multiplier))
    lev = Decimal(str(leverage))

    bars = aggregate(trade_1m, tf_min)
    highs = [b.high for b in bars]
    lows = [b.low for b in bars]
    closes = [b.close for b in bars]
    trend, sh_s, sl_s, span_s = ind.fibo_levels(highs, lows, lookback)
    decisions = [(b.end, i) for i, b in enumerate(bars) if start <= b.end < end]
    di = 0

    cash = Decimal(str(capital_usd))
    peak_eq = cash
    max_dd_pct = 0.0
    trades: list[SplitTrade] = []
    equity_curve: list[dict] = []
    setup: _Setup | None = None
    last_bar_idx = -1
    last_hour = None
    setups_placed = 0
    leg1_fills = 0
    leg2_fills = 0
    ambiguous = 0
    skips: dict[str, int] = {}

    def skip(reason: str) -> None:
        skips[reason] = skips.get(reason, 0) + 1

    def open_unrealized(price: float) -> Decimal:
        if setup is None:
            return D0
        px_d = Decimal(str(price))
        total = D0
        for lg in setup.legs:
            if lg.filled and lg.trade is not None:
                total += lg.trade.direction * lg.trade.qty * cv * (px_d - lg.trade.entry_price)
        return total

    def close_leg(lg: _PendingLeg, t: int, px: Decimal, reason: str, amb: bool = False) -> None:
        nonlocal cash, ambiguous
        tr = lg.trade
        assert tr is not None
        fee = tr.qty * cv * px * taker_fee
        gross = tr.direction * tr.qty * cv * (px - tr.entry_price)
        cash += gross - fee
        tr.exit_time = t
        tr.exit_price = px
        tr.gross = gross
        tr.fees += fee
        tr.reason = reason
        tr.ambiguous = amb
        if amb:
            ambiguous += 1
        trades.append(tr)
        lg.filled = False
        lg.trade = None

    last_t = start
    last_c = None
    for t, o, h, lo, c, _v in trade_1m:
        if t < start or t >= end:
            continue
        last_t, last_c = t, c
        O, H, L = Decimal(str(o)), Decimal(str(h)), Decimal(str(lo))

        # 1. Finalized signal bars: create a new setup when idle, or expire unfilled setup.
        while di < len(decisions) and decisions[di][0] <= t:
            _dt, i = decisions[di]
            di += 1
            last_bar_idx = i
            if setup is not None:
                has_filled = any(lg.filled for lg in setup.legs)
                if not has_filled and (i - setup.created_bar) >= pending_expire_bars:
                    setup = None
                    skip("expired_unfilled")
                continue

            d = trend[i]
            sp = span_s[i]
            if d == 0 or sp is None or sp <= 0 or closes[i] <= 0:
                continue
            if (d == 1 and direction_mode == "short") or (d == -1 and direction_mode == "long"):
                continue
            if (sp / closes[i]) * 100.0 < min_swing_pct:
                continue

            sh = float(sh_s[i])  # type: ignore[arg-type]
            sl = float(sl_s[i])  # type: ignore[arg-type]
            if d == 1:
                p1 = _round_tick(Decimal(str(sh - level_1 * sp)), tick)
                p2 = _round_tick(Decimal(str(sh - level_2 * sp)), tick)
                tp = _round_tick(Decimal(str(sh)), tick)
                stop = _round_tick(Decimal(str(sl - sl_buffer_pct * sp)), tick)
                # Price must still be above the first entry level so limit orders rest below market.
                if closes[i] <= float(p1):
                    continue
                avg_entry = (p1 + p2) / 2
                risk_per_unit = (avg_entry - stop) * cv
            else:
                p1 = _round_tick(Decimal(str(sl + level_1 * sp)), tick)
                p2 = _round_tick(Decimal(str(sl + level_2 * sp)), tick)
                tp = _round_tick(Decimal(str(sl)), tick)
                stop = _round_tick(Decimal(str(sh + sl_buffer_pct * sp)), tick)
                if closes[i] >= float(p1):
                    continue
                avg_entry = (p1 + p2) / 2
                risk_per_unit = (stop - avg_entry) * cv

            if risk_per_unit <= 0:
                continue
            per_contract_cost = avg_entry * cv * (entry_fee_rate + taker_fee) + slip * cv
            risk_usd = cash * Decimal(str(risk_pct)) / Decimal(100)
            total_qty = int((risk_usd / (risk_per_unit + per_contract_cost)).to_integral_value(ROUND_FLOOR))
            max_by_lev = int((cash * lev / (avg_entry * cv)).to_integral_value(ROUND_FLOOR))
            total_qty = min(total_qty, max_by_lev, inst.position_size_limit or total_qty)
            if total_qty < 2:
                skip("size_below_two_contracts")
                continue
            q1 = total_qty // 2
            q2 = total_qty - q1
            setup = _Setup(
                direction=d,
                swing_high=sh,
                swing_low=sl,
                stop_px=stop,
                target_px=tp,
                created_bar=i,
                legs=[
                    _PendingLeg(leg=1, price=p1, qty=q1),
                    _PendingLeg(leg=2, price=p2, qty=q2),
                ],
            )
            setups_placed += 1

        # 2. Process active setup limit fills & SL/TP exits on current 1m candle.
        if setup is not None:
            d = setup.direction
            any_filled_before = any(lg.filled for lg in setup.legs)
            # If price hits TP before any leg fills, cancel the resting setup.
            tp_touched = (d == 1 and H >= setup.target_px) or (d == -1 and L <= setup.target_px)
            if (
                not any_filled_before
                and tp_touched
                and not any((d == 1 and L <= lg.price) or (d == -1 and H >= lg.price) for lg in setup.legs)
            ):
                setup = None
                skip("missed_target_before_fill")
                continue

            if setup is not None:
                # Check unfilled limit legs
                for lg in setup.legs:
                    if lg.filled or lg.trade is not None:
                        continue
                    # Limit fill check: buy fills if candle trades at/below limit; sell fills if at/above.
                    hit = (d == 1 and L <= lg.price) or (d == -1 and H >= lg.price)
                    if hit:
                        margin_needed = lg.qty * cv * lg.price / lev
                        fee = lg.qty * cv * lg.price * entry_fee_rate
                        if margin_needed + fee > cash:
                            skip("insufficient_margin")
                            continue
                        cash -= fee
                        lg.filled = True
                        lg.trade = SplitTrade(
                            direction=d,
                            leg=lg.leg,
                            tf_min=tf_min,
                            qty=lg.qty,
                            entry_time=t,
                            entry_price=lg.price,
                            stop_price=setup.stop_px,
                            target_price=setup.target_px,
                            swing_high=setup.swing_high,
                            swing_low=setup.swing_low,
                            fees=fee,
                        )
                        if lg.leg == 1:
                            leg1_fills += 1
                        else:
                            leg2_fills += 1

                # Now evaluate SL / TP for all filled legs conservatively (SL first on same-bar ambiguity).
                filled_legs = [lg for lg in setup.legs if lg.filled and lg.trade is not None]
                if filled_legs:
                    stop_hit = (d == 1 and L <= setup.stop_px) or (d == -1 and H >= setup.stop_px)
                    tgt_hit = (d == 1 and H >= setup.target_px + tick) or (d == -1 and L <= setup.target_px - tick)
                    if stop_hit:
                        gapped = (d == 1 and O <= setup.stop_px) or (d == -1 and O >= setup.stop_px)
                        fill = (O - d * slip) if gapped else (setup.stop_px - d * slip)
                        for lg in filled_legs:
                            close_leg(lg, t, fill, "stop_gap" if gapped else "stop", amb=tgt_hit)
                        setup = None
                    elif tgt_hit:
                        for lg in filled_legs:
                            close_leg(lg, t, setup.target_px, "target")
                        setup = None

        # Track drawdown & hourly equity curve.
        eq = cash + (open_unrealized(c) if setup is not None else D0)
        peak_eq = max(peak_eq, eq)
        if peak_eq > 0:
            dd = float((peak_eq - eq) / peak_eq * Decimal(100))
            max_dd_pct = max(max_dd_pct, dd)
        if t // 3600 != last_hour:
            last_hour = t // 3600
            equity_curve.append({"time": int(t), "equity_usd": round(float(eq), 2)})

    # Close any open legs at end of data.
    if setup is not None and last_c is not None:
        end_px = Decimal(str(last_c))
        for lg in setup.legs:
            if lg.filled and lg.trade is not None:
                close_leg(lg, last_t, end_px, "end_of_data")

    wins = [tr for tr in trades if tr.net > 0]
    losses = [tr for tr in trades if tr.net <= 0]
    gross_win = sum((tr.net for tr in wins), D0)
    gross_loss = abs(sum((tr.net for tr in losses), D0))
    net_pnl = float(cash - Decimal(str(capital_usd)))
    ret_pct = (net_pnl / capital_usd) * 100.0 if capital_usd > 0 else 0.0
    pf = float(gross_win / gross_loss) if gross_loss > 0 else (None if not wins else 99.9)
    win_rate = (len(wins) / len(trades) * 100.0) if trades else None
    fees_total = float(sum((tr.fees for tr in trades), D0))
    gross_total = float(sum((tr.gross for tr in trades), D0))
    avg_win = float(gross_win / len(wins)) if wins else None
    avg_loss = float(sum((tr.net for tr in losses), D0) / len(losses)) if losses else None

    # Theoretical R:R for default levels (leg 1, leg 2, blended 50/50)
    rr_l1 = level_1 / max(1e-9, (1.0 + sl_buffer_pct) - level_1)
    rr_l2 = level_2 / max(1e-9, (1.0 + sl_buffer_pct) - level_2)
    avg_lvl = (level_1 + level_2) / 2.0
    rr_avg = avg_lvl / max(1e-9, (1.0 + sl_buffer_pct) - avg_lvl)

    # Downsample equity curve to max 240 points for UI charts.
    if len(equity_curve) > 240:
        step = max(1, len(equity_curve) // 240)
        equity_curve = [pt for idx, pt in enumerate(equity_curve) if idx % step == 0 or idx == len(equity_curve) - 1]

    return {
        "tf_min": tf_min,
        "lookback": lookback,
        "level_1": level_1,
        "level_2": level_2,
        "sl_buffer_pct": sl_buffer_pct,
        "capital_usd": capital_usd,
        "final_equity_usd": round(float(cash), 2),
        "risk_pct": risk_pct,
        "leverage": leverage,
        "theoretical_rr": {
            "leg_1": round(rr_l1, 2),
            "leg_2": round(rr_l2, 2),
            "blended": round(rr_avg, 2),
        },
        "summary": {
            "setups_placed": setups_placed,
            "trades": len(trades),
            "leg_1_fills": leg1_fills,
            "leg_2_fills": leg2_fills,
            "wins": len(wins),
            "losses": len(losses),
            "win_rate_pct": round(win_rate, 2) if win_rate is not None else None,
            "profit_factor": round(pf, 3) if pf is not None else None,
            "gross_pnl_usd": round(gross_total, 2),
            "fees_usd": round(fees_total, 2),
            "net_pnl_usd": round(net_pnl, 2),
            "total_return_pct": round(ret_pct, 2),
            "max_drawdown_pct": round(max_dd_pct, 2),
            "avg_win_usd": round(avg_win, 4) if avg_win is not None else None,
            "avg_loss_usd": round(avg_loss, 4) if avg_loss is not None else None,
            "ambiguous_exits": ambiguous,
            "skips": skips,
        },
        "equity_curve": equity_curve,
        "trades": [tr.to_json() for tr in trades[-200:]],
        "bars_scanned": last_bar_idx + 1,
        "last_timestamp_utc": datetime.fromtimestamp(last_t, UTC).isoformat() if last_t else None,
    }
