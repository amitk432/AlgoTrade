"""Causal bar aggregation from 1-minute candles.

A bar covers the half-open interval [start, start + tf) and becomes *available* at start + tf (+ delay): no
decision may read it earlier. Bars are anchored to the UTC epoch plus `anchor_min` (e.g. anchor 330 aligns daily
bars to 05:30 UTC = 11:00 IST). Intervals with no 1m candles produce no bar (documented "skip" empty-bar policy);
nothing is forward-filled. Sub-minute timeframes are refused: the only history is 1-minute candles.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass

SUPPORTED_TF_MIN = (1, 3, 5, 10, 15, 30, 60, 120, 240, 360, 720, 1440, 10080)


@dataclass(frozen=True, slots=True)
class Bar:
    start: int  # epoch seconds, inclusive
    end: int  # exclusive; also the earliest time the bar is known
    open: float
    high: float
    low: float
    close: float
    volume: float  # contracts (Delta candle volume for the traded symbol)
    minutes: int  # 1m candles that formed it (provenance: < tf means some minutes had no trades)


def aggregate(candles: Iterable[tuple], tf_min: int, anchor_min: int = 0) -> list[Bar]:
    """candles: time-ordered (time_s, open, high, low, close, volume) 1m rows."""
    if tf_min not in SUPPORTED_TF_MIN and tf_min < 1:
        raise ValueError(f"unsupported timeframe {tf_min}m (minimum 1m: no sub-minute history exists)")
    step = tf_min * 60
    offset = (anchor_min * 60) % step
    bars: list[Bar] = []
    cur = None
    for t, o, h, lo, c, v in candles:
        start = t - ((t - offset) % step)
        if cur is None or start != cur[0]:
            if cur is not None:
                bars.append(Bar(cur[0], cur[0] + step, cur[1], cur[2], cur[3], cur[4], cur[5], cur[6]))
            cur = [start, o, h, lo, c, v or 0.0, 1]
        else:
            cur[2] = max(cur[2], h)
            cur[3] = min(cur[3], lo)
            cur[4] = c
            cur[5] += v or 0.0
            cur[6] += 1
    if cur is not None:
        bars.append(Bar(cur[0], cur[0] + step, cur[1], cur[2], cur[3], cur[4], cur[5], cur[6]))
    return bars


def drop_unfinished(bars: list[Bar], now_s: int) -> list[Bar]:
    """Live use: the newest bar is only usable once its interval has ended."""
    return [b for b in bars if b.end <= now_s]


def asof_index(bars: list[Bar], t: int, delay_s: int = 0) -> int:
    """Index of the last bar available at time t (bar.end + delay <= t), or -1. Bars must be time-ordered."""
    lo, hi = 0, len(bars)
    while lo < hi:
        mid = (lo + hi) // 2
        if bars[mid].end + delay_s <= t:
            lo = mid + 1
        else:
            hi = mid
    return lo - 1
