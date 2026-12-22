"""Typed, versioned strategy definitions and the signal templates they reference.

A StrategySpec is pure data with a canonical hash; the same spec drives backtest and paper decisions.
Signals come from a registry of typed templates or from an allowlisted rule tree ("rules" template) —
never from eval/exec or user code. Every signal at bar i is computed from bars 0..i only.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, time
from typing import Any, Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field, model_validator

from app.gold import indicators as ind
from app.gold.bars import SUPPORTED_TF_MIN, Bar

Kind = Literal["none", "percent", "points", "atr"]


class Level(BaseModel):
    """A distance from entry: percent of entry price, price points, or ATR multiples (signal timeframe)."""

    kind: Kind = "none"
    value: float = Field(default=0.0, ge=0)

    @model_validator(mode="after")
    def _v(self):
        if self.kind != "none" and self.value <= 0:
            raise ValueError(f"{self.kind} level needs a positive value")
        return self


class Trailing(Level):
    activate_r: float = Field(default=0.0, ge=0)  # start trailing after this many R of favourable move (0 = at once)


class Sizing(BaseModel):
    mode: Literal["fixed_contracts", "risk_pct", "notional_pct"] = "risk_pct"
    value: float = Field(default=1.0, gt=0)  # contracts | % equity at risk per trade | % equity as notional

    @model_validator(mode="after")
    def _v(self):
        if self.mode == "risk_pct" and self.value > 5:
            raise ValueError("risk_pct above 5% per trade is refused")
        if self.mode == "fixed_contracts" and self.value != int(self.value):
            raise ValueError("fixed_contracts must be a whole number")
        return self


class Costs(BaseModel):
    """Execution model for candle replay (no historical quotes exist, so spread is an assumption)."""

    half_spread_ticks: float = Field(default=1.0, ge=0)  # observed live XAUT spread is ~2 ticks wide
    slippage_ticks: float = Field(default=1.0, ge=0)
    latency_s: int = Field(default=1, ge=0, le=300)
    fee_multiplier: float = Field(default=1.0, ge=0)  # stress knob; 1 = taker fee + GST from the spec
    funding: Literal["estimated", "none"] = "estimated"
    funding_multiplier: float = Field(default=1.0, ge=0)


SessionPreset = Literal["all", "asia", "london", "new_york", "london_ny_overlap"]
SESSIONS: dict[str, tuple[str, time, time]] = {
    "asia": ("Asia/Singapore", time(8, 0), time(16, 0)),
    "london": ("Europe/London", time(8, 0), time(16, 30)),
    "new_york": ("America/New_York", time(8, 0), time(17, 0)),
}


class Session(BaseModel):
    preset: SessionPreset = "all"
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])  # Monday=0, in the session's zone
    flat_outside: bool = False  # close open positions when the session ends

    def contains(self, ts: int) -> bool:
        if self.preset == "all":
            return datetime.fromtimestamp(ts, UTC).weekday() in self.weekdays
        if self.preset == "london_ny_overlap":
            return _in(SESSIONS["london"], ts, self.weekdays) and _in(SESSIONS["new_york"], ts, self.weekdays)
        return _in(SESSIONS[self.preset], ts, self.weekdays)


def _in(sess: tuple[str, time, time], ts: int, weekdays: list[int]) -> bool:
    tz, start, end = sess
    local = datetime.fromtimestamp(ts, ZoneInfo(tz))  # DST handled by the zone database
    return local.weekday() in weekdays and start <= local.time() < end


class StrategySpec(BaseModel):
    name: str = Field(default="strategy", max_length=80)
    template: str
    params: dict[str, float] = Field(default_factory=dict)
    rules: dict[str, Any] | None = None  # only for template "rules"
    symbol: str = "XAUTUSD"
    direction: Literal["long", "short", "both"] = "both"
    signal_tf_min: int = 15
    confirm_tf_min: int | None = None  # trend filter on a higher timeframe (last finalized bar only)
    confirm_ema: int = Field(default=50, ge=2, le=400)
    adx_min: float | None = Field(default=None, ge=0, le=100)
    stop: Level = Field(default_factory=lambda: Level(kind="atr", value=2))
    target: Level = Field(default_factory=Level)
    trailing: Trailing = Field(default_factory=Trailing)
    breakeven_r: float | None = Field(default=None, gt=0)  # move stop to entry + costs after this many R
    max_hold_bars: int | None = Field(default=None, ge=1)
    cooldown_bars: int = Field(default=0, ge=0)
    atr_len: int = Field(default=14, ge=2, le=200)
    sizing: Sizing = Field(default_factory=Sizing)
    leverage: float = Field(default=5, gt=0, le=20)  # research default; live leverage needs explicit review
    capital_usd: float = Field(default=1000, gt=0)
    costs: Costs = Field(default_factory=Costs)
    session: Session = Field(default_factory=Session)
    schema_version: int = 1

    @model_validator(mode="after")
    def _validate(self):
        if self.signal_tf_min not in SUPPORTED_TF_MIN:
            raise ValueError(f"signal timeframe {self.signal_tf_min}m not supported")
        if self.confirm_tf_min is not None and (
            self.confirm_tf_min not in SUPPORTED_TF_MIN or self.confirm_tf_min < self.signal_tf_min
        ):
            raise ValueError("confirmation timeframe must be supported and >= signal timeframe")
        tpl = TEMPLATES.get(self.template)
        if tpl is None:
            raise ValueError(f"unknown template {self.template}")
        tpl.validate(self)
        if self.sizing.mode == "risk_pct" and self.stop.kind == "none":
            raise ValueError("risk-based sizing needs a stop")
        return self

    def canonical(self) -> str:
        return json.dumps(self.model_dump(mode="json"), sort_keys=True, separators=(",", ":"))

    @property
    def hash(self) -> str:
        return hashlib.sha256(self.canonical().encode()).hexdigest()[:16]


# ------------------------------------------------------------------------------------------------ signals


@dataclass
class Signals:
    long_entry: list[bool]
    long_exit: list[bool]
    short_entry: list[bool]
    short_exit: list[bool]


def _cols(bars: list[Bar]):
    return [b.open for b in bars], [b.high for b in bars], [b.low for b in bars], [b.close for b in bars]


def _cross_up(a, b, i) -> bool:
    return i > 0 and None not in (a[i], b[i], a[i - 1], b[i - 1]) and a[i - 1] <= b[i - 1] and a[i] > b[i]


def _cross_dn(a, b, i) -> bool:
    return i > 0 and None not in (a[i], b[i], a[i - 1], b[i - 1]) and a[i - 1] >= b[i - 1] and a[i] < b[i]


def _empty(n) -> Signals:
    return Signals([False] * n, [False] * n, [False] * n, [False] * n)


@dataclass
class Template:
    name: str
    title: str
    params: dict[str, tuple[float, float, float]]  # name -> (min, max, default)
    fn: Callable[[list[Bar], dict], Signals]
    check: Callable[[dict], str | None] = lambda p: None
    description: str = ""

    def validate(self, spec: StrategySpec) -> None:
        for k, v in spec.params.items():
            if k not in self.params:
                raise ValueError(f"{self.name}: unknown parameter {k}")
            lo, hi, _ = self.params[k]
            if not lo <= v <= hi:
                raise ValueError(f"{self.name}: {k}={v} outside [{lo}, {hi}]")
        problem = self.check(self.resolved(spec.params))
        if problem:
            raise ValueError(f"{self.name}: {problem}")
        if self.name == "rules":
            validate_rules(spec.rules)

    def resolved(self, params: dict) -> dict:
        return {k: params.get(k, d) for k, (_, _, d) in self.params.items()}


def _ma_cross(kind):
    def fn(bars, p):
        _, _, _, c = _cols(bars)
        f = (ind.ema if kind == "ema" else ind.sma)(c, int(p["fast"]))
        s = (ind.ema if kind == "ema" else ind.sma)(c, int(p["slow"]))
        n = len(bars)
        sig = _empty(n)
        for i in range(n):
            up, dn = _cross_up(f, s, i), _cross_dn(f, s, i)
            sig.long_entry[i] = sig.short_exit[i] = up
            sig.short_entry[i] = sig.long_exit[i] = dn
        return sig
    return fn


def _rsi_rev(bars, p):
    _, _, _, c = _cols(bars)
    r = ind.rsi(c, int(p["length"]))
    lo, hi = p["lower"], p["upper"]
    n = len(bars)
    sig = _empty(n)
    for i in range(1, n):
        if r[i] is None or r[i - 1] is None:
            continue
        sig.long_entry[i] = r[i - 1] < lo <= r[i]  # turns back up through the oversold line
        sig.short_entry[i] = r[i - 1] > hi >= r[i]
        sig.long_exit[i] = r[i] >= 50
        sig.short_exit[i] = r[i] <= 50
    return sig


def _boll_rev(bars, p):
    _, _, _, c = _cols(bars)
    lo, mid, up = ind.bollinger(c, int(p["length"]), p["dev"])
    n = len(bars)
    sig = _empty(n)
    for i in range(1, n):
        if lo[i] is None or lo[i - 1] is None:
            continue
        sig.long_entry[i] = c[i - 1] < lo[i - 1] and c[i] >= lo[i]  # re-enters the band from below
        sig.short_entry[i] = c[i - 1] > up[i - 1] and c[i] <= up[i]
        sig.long_exit[i] = c[i] >= mid[i]
        sig.short_exit[i] = c[i] <= mid[i]
    return sig


def _boll_break(bars, p):
    _, _, _, c = _cols(bars)
    lo, mid, up = ind.bollinger(c, int(p["length"]), p["dev"])
    n = len(bars)
    sig = _empty(n)
    for i in range(n):
        if lo[i] is None:
            continue
        sig.long_entry[i] = c[i] > up[i]
        sig.short_entry[i] = c[i] < lo[i]
        sig.long_exit[i] = c[i] < mid[i]
        sig.short_exit[i] = c[i] > mid[i]
    return sig


def _donchian(bars, p):
    _, h, lo_, c = _cols(bars)
    up, dn = ind.donchian(h, lo_, int(p["length"]))  # prior-n-bar channel
    xup, xlo = ind.donchian(h, lo_, int(p["exit_length"]))
    n = len(bars)
    sig = _empty(n)
    for i in range(n):
        if up[i] is None or xlo[i] is None:
            continue
        sig.long_entry[i] = c[i] > up[i]
        sig.short_entry[i] = c[i] < dn[i]
        sig.long_exit[i] = c[i] < xlo[i]
        sig.short_exit[i] = c[i] > xup[i]
    return sig


def _macd(bars, p):
    _, _, _, c = _cols(bars)
    line, sigl, _ = ind.macd(c, int(p["fast"]), int(p["slow"]), int(p["signal"]))
    n = len(bars)
    sig = _empty(n)
    for i in range(n):
        up, dn = _cross_up(line, sigl, i), _cross_dn(line, sigl, i)
        sig.long_entry[i] = sig.short_exit[i] = up
        sig.short_entry[i] = sig.long_exit[i] = dn
    return sig


def _supertrend(bars, p):
    _, h, lo, c = _cols(bars)
    _, d = ind.supertrend(h, lo, c, int(p["length"]), p["mult"])
    n = len(bars)
    sig = _empty(n)
    for i in range(1, n):
        sig.long_entry[i] = sig.short_exit[i] = d[i - 1] == -1 and d[i] == 1
        sig.short_entry[i] = sig.long_exit[i] = d[i - 1] == 1 and d[i] == -1
    return sig


def _vwap_rev(bars, p):
    _, h, lo, c = _cols(bars)
    vw = ind.vwap(bars, lambda b: b.start // 86400)  # UTC-day session reset
    a = ind.atr(h, lo, c, int(p["atr_length"]))
    n = len(bars)
    sig = _empty(n)
    k = p["band_atr"]
    for i in range(n):
        if vw[i] is None or a[i] is None:
            continue
        sig.long_entry[i] = c[i] < vw[i] - k * a[i]
        sig.short_entry[i] = c[i] > vw[i] + k * a[i]
        sig.long_exit[i] = c[i] >= vw[i]
        sig.short_exit[i] = c[i] <= vw[i]
    return sig


def _squeeze(bars, p):
    _, h, lo, c = _cols(bars)
    n_ = int(p["length"])
    blo, mid, bup = ind.bollinger(c, n_, 2.0)
    a = ind.atr(h, lo, c, n_)
    n = len(bars)
    sig = _empty(n)
    for i in range(1, n):
        if None in (blo[i - 1], a[i - 1], blo[i]):
            continue
        squeezed = (bup[i - 1] - blo[i - 1]) < p["squeeze_atr"] * a[i - 1]  # bands inside k*ATR on the prior bar
        sig.long_entry[i] = squeezed and c[i] > bup[i]
        sig.short_entry[i] = squeezed and c[i] < blo[i]
        sig.long_exit[i] = c[i] < mid[i]
        sig.short_exit[i] = c[i] > mid[i]
    return sig


def _orb(bars, p):
    """Opening range breakout: range = first `range_bars` bars of each UTC day starting at `open_hour`;
    trades only after the range is complete; exits at the day boundary via max hold / session flat."""
    n = len(bars)
    sig = _empty(n)
    rb, oh = int(p["range_bars"]), int(p["open_hour"])
    day_hi: dict[int, float] = {}
    day_lo: dict[int, float] = {}
    count: dict[int, int] = {}
    for i, b in enumerate(bars):
        day = (b.start - oh * 3600) // 86400
        if (b.start - oh * 3600) % 86400 < 0:
            continue
        cnt = count.get(day, 0)
        if cnt < rb:
            day_hi[day] = max(day_hi.get(day, b.high), b.high)
            day_lo[day] = min(day_lo.get(day, b.low), b.low)
            count[day] = cnt + 1
            continue
        sig.long_entry[i] = b.close > day_hi[day]
        sig.short_entry[i] = b.close < day_lo[day]
        sig.long_exit[i] = b.close < day_lo[day]
        sig.short_exit[i] = b.close > day_hi[day]
    return sig


def _fibo_retracement(bars, p):
    """Causal Fibonacci pullback strategy anchored on prior `lookback` bars.

    In an uptrend impulse (swing high newer than swing low), enter long when price pulls back into
    [swing_high - entry_high * span, swing_high - entry_low * span] and closes bullish; exit on break
    below swing_high - invalidation * span. Mirrored for downtrend impulses.
    """
    o, h, lo, c = _cols(bars)
    lookback = int(p["lookback"])
    e_lo = float(p["entry_low"])
    e_hi = float(p["entry_high"])
    inval = float(p["invalidation"])
    min_pct = float(p["min_swing_pct"])
    trend, sh, sl, span = ind.fibo_levels(h, lo, lookback)
    n = len(bars)
    sig = _empty(n)
    for i in range(n):
        d = trend[i]
        sp = span[i]
        if d == 0 or sp is None or sp <= 0 or c[i] <= 0:
            continue
        if (sp / c[i]) * 100.0 < min_pct:
            continue
        if d == 1:
            zone_top = sh[i] - e_lo * sp  # type: ignore[operator]
            zone_bot = sh[i] - e_hi * sp  # type: ignore[operator]
            inval_px = sh[i] - inval * sp  # type: ignore[operator]
            if lo[i] <= zone_top and h[i] >= zone_bot and c[i] > o[i] and c[i] >= zone_bot:
                sig.long_entry[i] = True
            if c[i] < inval_px:
                sig.long_exit[i] = True
        else:
            zone_bot = sl[i] + e_lo * sp  # type: ignore[operator]
            zone_top = sl[i] + e_hi * sp  # type: ignore[operator]
            inval_px = sl[i] + inval * sp  # type: ignore[operator]
            if h[i] >= zone_bot and lo[i] <= zone_top and c[i] < o[i] and c[i] <= zone_top:
                sig.short_entry[i] = True
            if c[i] > inval_px:
                sig.short_exit[i] = True
    return sig


def _hold(bars, p):
    sig = _empty(len(bars))
    sig.long_entry = [True] * len(bars)  # engine enters at the first eligible bar (and re-enters after a stop)
    return sig


def _rules_fn(bars, p, rules=None):
    return evaluate_rules(bars, rules or {})


TEMPLATES: dict[str, Template] = {}


def _reg(t: Template):
    TEMPLATES[t.name] = t


_reg(Template("buy_hold", "Buy & hold benchmark", {}, _hold, description="Long from the first eligible bar, never exits on signal."))
_reg(Template("ema_cross", "EMA crossover", {"fast": (2, 100, 20), "slow": (5, 400, 50)}, _ma_cross("ema"),
              lambda p: None if p["fast"] < p["slow"] else "fast must be < slow"))
_reg(Template("sma_cross", "SMA crossover", {"fast": (2, 100, 20), "slow": (5, 400, 50)}, _ma_cross("sma"),
              lambda p: None if p["fast"] < p["slow"] else "fast must be < slow"))
_reg(Template("rsi_reversion", "RSI mean reversion", {"length": (2, 50, 14), "lower": (5, 45, 30), "upper": (55, 95, 70)},
              _rsi_rev))
_reg(Template("bollinger_reversion", "Bollinger mean reversion", {"length": (5, 100, 20), "dev": (1, 4, 2)}, _boll_rev))
_reg(Template("bollinger_breakout", "Bollinger volatility breakout", {"length": (5, 100, 20), "dev": (1, 4, 2)},
              _boll_break))
_reg(Template("donchian_breakout", "Donchian breakout", {"length": (5, 200, 20), "exit_length": (2, 100, 10)}, _donchian,
              lambda p: None if p["exit_length"] <= p["length"] else "exit_length must be <= length"))
_reg(Template("macd_trend", "MACD trend", {"fast": (2, 50, 12), "slow": (5, 100, 26), "signal": (2, 50, 9)}, _macd,
              lambda p: None if p["fast"] < p["slow"] else "fast must be < slow"))
_reg(Template("supertrend", "ATR Supertrend", {"length": (5, 50, 10), "mult": (1, 6, 3)}, _supertrend))
_reg(Template("vwap_reversion", "VWAP reversion (UTC-day reset)", {"atr_length": (5, 50, 14), "band_atr": (0.5, 5, 1.5)},
              _vwap_rev))
_reg(Template("vol_squeeze", "Volatility compression breakout", {"length": (10, 100, 20), "squeeze_atr": (1, 6, 3)},
              _squeeze))
_reg(Template("opening_range", "Opening range breakout", {"range_bars": (1, 24, 4), "open_hour": (0, 23, 7)}, _orb))
_reg(Template(
    "fibo_retracement",
    "Fibonacci retracement",
    {
        "lookback": (10, 200, 50),
        "entry_low": (0.1, 0.85, 0.382),
        "entry_high": (0.15, 0.95, 0.618),
        "invalidation": (0.5, 1.2, 0.786),
        "min_swing_pct": (0.05, 10.0, 0.3),
    },
    _fibo_retracement,
    lambda p: (
        "entry_low must be < entry_high"
        if p["entry_low"] >= p["entry_high"]
        else ("invalidation must be > entry_high" if p["invalidation"] <= p["entry_high"] else None)
    ),
    description="Pullback entries inside the Fibonacci retracement zone (default 0.382–0.618) anchored to prior swing high/low bars, with invalidation exit (default 0.786). Pair with Higher-TF Confirmation EMA for multi-timeframe alignment.",
))
_reg(Template("rules", "Custom rules (AND/OR builder)", {}, _rules_fn))


def compute_signals(spec: StrategySpec, bars: list[Bar]) -> Signals:
    tpl = TEMPLATES[spec.template]
    if spec.template == "rules":
        return evaluate_rules(bars, spec.rules or {})
    return tpl.fn(bars, tpl.resolved(spec.params))


# ------------------------------------------------------------------------------------------------ rule trees

INDICATORS: dict[str, tuple[int, Callable]] = {
    # name -> (number of integer/float args, fn(bars, *args) -> series)
    "sma": (1, lambda bars, n: ind.sma([b.close for b in bars], int(n))),
    "ema": (1, lambda bars, n: ind.ema([b.close for b in bars], int(n))),
    "wma": (1, lambda bars, n: ind.wma([b.close for b in bars], int(n))),
    "rsi": (1, lambda bars, n: ind.rsi([b.close for b in bars], int(n))),
    "atr": (1, lambda bars, n: ind.atr(*_cols(bars)[1:], int(n))),
    "roc": (1, lambda bars, n: ind.roc([b.close for b in bars], int(n))),
    "adx": (1, lambda bars, n: ind.adx(*_cols(bars)[1:], int(n))[2]),
    "boll_upper": (2, lambda bars, n, k: ind.bollinger([b.close for b in bars], int(n), float(k))[2]),
    "boll_lower": (2, lambda bars, n, k: ind.bollinger([b.close for b in bars], int(n), float(k))[0]),
    "donchian_upper": (1, lambda bars, n: ind.donchian(*_cols(bars)[1:3], int(n))[0]),
    "donchian_lower": (1, lambda bars, n: ind.donchian(*_cols(bars)[1:3], int(n))[1]),
    "volume_z": (1, lambda bars, n: ind.zscore([b.volume for b in bars], int(n))),
}
PRICES = ("open", "high", "low", "close")
OPS = ("gt", "lt", "ge", "le", "cross_above", "cross_below")
MAX_RULE_NODES = 40


def _count(node) -> int:
    if not isinstance(node, dict):
        raise TypeError("rule node must be an object")
    for key in ("all", "any"):
        if key in node:
            if not isinstance(node[key], list) or not node[key]:
                raise ValueError(f"'{key}' needs a non-empty list")
            return 1 + sum(_count(c) for c in node[key])
    if "not" in node:
        return 1 + _count(node["not"])
    if node.get("op") not in OPS:
        raise ValueError(f"unknown operator {node.get('op')}")
    for side in ("left", "right"):
        _check_operand(node.get(side))
    return 1


def _check_operand(o) -> None:
    if not isinstance(o, dict):
        raise TypeError("operand must be an object")
    if "const" in o:
        float(o["const"])
    elif "price" in o:
        if o["price"] not in PRICES:
            raise ValueError(f"unknown price field {o['price']}")
    elif "ind" in o:
        spec = INDICATORS.get(o["ind"])
        if spec is None:
            raise ValueError(f"indicator {o['ind']} not allowed")
        args = o.get("args") or []
        if len(args) != spec[0] or any(not (0 < float(a) <= 500) for a in args):
            raise ValueError(f"{o['ind']} needs {spec[0]} argument(s) in (0, 500]")
    else:
        raise ValueError("operand needs const, price or ind")


def validate_rules(rules: dict | None) -> None:
    if not rules:
        raise ValueError("rules template needs at least one rule group")
    total = 0
    for key in ("long_entry", "long_exit", "short_entry", "short_exit"):
        if key in rules and rules[key] is not None:
            total += _count(rules[key])
    if not total:
        raise ValueError("no rule groups given")
    if total > MAX_RULE_NODES:
        raise ValueError(f"rule tree too complex ({total} > {MAX_RULE_NODES} nodes)")


def evaluate_rules(bars: list[Bar], rules: dict) -> Signals:
    cache: dict[str, list] = {}

    def series(o) -> list:
        if "const" in o:
            return [float(o["const"])] * len(bars)
        if "price" in o:
            return [getattr(b, o["price"]) for b in bars]
        key = json.dumps(o, sort_keys=True)
        if key not in cache:
            cache[key] = INDICATORS[o["ind"]][1](bars, *(o.get("args") or []))
        return cache[key]

    def ev(node) -> list[bool]:
        n = len(bars)
        if "all" in node:
            parts = [ev(c) for c in node["all"]]
            return [all(p[i] for p in parts) for i in range(n)]
        if "any" in node:
            parts = [ev(c) for c in node["any"]]
            return [any(p[i] for p in parts) for i in range(n)]
        if "not" in node:
            return [not v for v in ev(node["not"])]
        a, b, op = series(node["left"]), series(node["right"]), node["op"]
        out = []
        for i in range(n):
            if a[i] is None or b[i] is None:
                out.append(False)
            elif op == "cross_above":
                out.append(_cross_up(a, b, i))
            elif op == "cross_below":
                out.append(_cross_dn(a, b, i))
            else:
                out.append({"gt": a[i] > b[i], "lt": a[i] < b[i], "ge": a[i] >= b[i], "le": a[i] <= b[i]}[op])
        return out

    n = len(bars)
    get = lambda k: ev(rules[k]) if rules.get(k) else [False] * n
    return Signals(get("long_entry"), get("long_exit"), get("short_entry"), get("short_exit"))
