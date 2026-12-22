"""Causal technical indicators on bar series. Each returns a list aligned with the input; warmup values are None.

Conventions (documented in docs/gold/FINANCIAL_FORMULAS.md):
- Value at index i uses bars 0..i only (no centred windows, no negative shifts, no full-series normalisation).
- EMA is seeded with the SMA of the first `n` values; Wilder smoothing (RSI, ATR, ADX) uses alpha = 1/n,
  seeded with the simple average of the first n inputs.
- Donchian channels exclude the current bar (prior n bars), so a close above the upper band is a real breakout.
- Rolling standard deviation is the population stdev (ddof=0), as in Bollinger's definition.
"""

from __future__ import annotations

import math
from collections import deque

Series = list[float | None]


def sma(x: list[float], n: int) -> Series:
    out: Series = [None] * len(x)
    s = 0.0
    for i, v in enumerate(x):
        s += v
        if i >= n:
            s -= x[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def ema(x: list[float], n: int) -> Series:
    out: Series = [None] * len(x)
    if len(x) < n:
        return out
    k = 2 / (n + 1)
    prev = sum(x[:n]) / n
    out[n - 1] = prev
    for i in range(n, len(x)):
        prev = x[i] * k + prev * (1 - k)
        out[i] = prev
    return out


def wma(x: list[float], n: int) -> Series:
    out: Series = [None] * len(x)
    denom = n * (n + 1) / 2
    for i in range(n - 1, len(x)):
        out[i] = sum(x[i - n + 1 + j] * (j + 1) for j in range(n)) / denom
    return out


def _wilder(x: list[float], n: int, start: int = 0) -> Series:
    """Wilder smoothing of x[start:], seeded with the mean of the first n values."""
    out: Series = [None] * len(x)
    if len(x) - start < n:
        return out
    prev = sum(x[start:start + n]) / n
    out[start + n - 1] = prev
    for i in range(start + n, len(x)):
        prev = (prev * (n - 1) + x[i]) / n
        out[i] = prev
    return out


def rsi(close: list[float], n: int = 14) -> Series:
    out: Series = [None] * len(close)
    if len(close) <= n:
        return out
    gains = [0.0] + [max(close[i] - close[i - 1], 0.0) for i in range(1, len(close))]
    losses = [0.0] + [max(close[i - 1] - close[i], 0.0) for i in range(1, len(close))]
    ag, al = _wilder(gains, n, 1), _wilder(losses, n, 1)
    for i in range(len(close)):
        if ag[i] is None:
            continue
        if al[i] == 0:
            out[i] = 100.0 if ag[i] > 0 else 50.0
        else:
            out[i] = 100 - 100 / (1 + ag[i] / al[i])
    return out


def macd(close: list[float], fast: int = 12, slow: int = 26, signal: int = 9) -> tuple[Series, Series, Series]:
    ef, es = ema(close, fast), ema(close, slow)
    line: Series = [None if a is None or b is None else a - b for a, b in zip(ef, es, strict=True)]
    first = next((i for i, v in enumerate(line) if v is not None), None)
    sig: Series = [None] * len(close)
    if first is not None:
        tail = ema([v for v in line[first:]], signal)  # type: ignore[misc]
        sig[first:] = tail
    hist: Series = [None if a is None or b is None else a - b for a, b in zip(line, sig, strict=True)]
    return line, sig, hist


def true_range(high: list[float], low: list[float], close: list[float]) -> list[float]:
    tr = [high[0] - low[0]] if high else []
    for i in range(1, len(high)):
        tr.append(max(high[i] - low[i], abs(high[i] - close[i - 1]), abs(low[i] - close[i - 1])))
    return tr


def atr(high: list[float], low: list[float], close: list[float], n: int = 14) -> Series:
    return _wilder(true_range(high, low, close), n)


def adx(high: list[float], low: list[float], close: list[float], n: int = 14) -> tuple[Series, Series, Series]:
    """(+DI, -DI, ADX) per Wilder."""
    size = len(close)
    plus_dm, minus_dm = [0.0], [0.0]
    for i in range(1, size):
        up, down = high[i] - high[i - 1], low[i - 1] - low[i]
        plus_dm.append(up if up > down and up > 0 else 0.0)
        minus_dm.append(down if down > up and down > 0 else 0.0)
    tr = true_range(high, low, close)
    atr_s, pdm, mdm = _wilder(tr, n, 1), _wilder(plus_dm, n, 1), _wilder(minus_dm, n, 1)
    pdi: Series = [None] * size
    mdi: Series = [None] * size
    dx = [0.0] * size
    first = None
    for i in range(size):
        if atr_s[i] is None or atr_s[i] == 0:
            continue
        pdi[i] = 100 * pdm[i] / atr_s[i]
        mdi[i] = 100 * mdm[i] / atr_s[i]
        s = pdi[i] + mdi[i]
        dx[i] = 0.0 if s == 0 else 100 * abs(pdi[i] - mdi[i]) / s
        first = i if first is None else first
    adx_s: Series = [None] * size
    if first is not None:
        adx_s = _wilder(dx, n, first)
    return pdi, mdi, adx_s


def rolling_std(x: list[float], n: int) -> Series:
    out: Series = [None] * len(x)
    for i in range(n - 1, len(x)):
        w = x[i - n + 1:i + 1]
        m = sum(w) / n
        out[i] = math.sqrt(sum((v - m) ** 2 for v in w) / n)
    return out


def bollinger(close: list[float], n: int = 20, k: float = 2.0) -> tuple[Series, Series, Series]:
    mid, sd = sma(close, n), rolling_std(close, n)
    up: Series = [None if m is None else m + k * s for m, s in zip(mid, sd, strict=True)]  # type: ignore[operator]
    lo: Series = [None if m is None else m - k * s for m, s in zip(mid, sd, strict=True)]  # type: ignore[operator]
    return lo, mid, up


def donchian(high: list[float], low: list[float], n: int) -> tuple[Series, Series]:
    """(upper, lower) over the PRIOR n bars (excludes bar i)."""
    up: Series = [None] * len(high)
    lo: Series = [None] * len(high)
    hq: deque = deque()
    lq: deque = deque()
    for i in range(len(high)):
        if i >= n:
            up[i] = high[hq[0]]
            lo[i] = low[lq[0]]
        while hq and high[hq[-1]] <= high[i]:
            hq.pop()
        hq.append(i)
        while lq and low[lq[-1]] >= low[i]:
            lq.pop()
        lq.append(i)
        while hq[0] <= i - n:
            hq.popleft()
        while lq[0] <= i - n:
            lq.popleft()
    return up, lo


def stochastic(high: list[float], low: list[float], close: list[float], n: int = 14, d: int = 3) -> tuple[Series, Series]:
    k: Series = [None] * len(close)
    for i in range(n - 1, len(close)):
        hh, ll = max(high[i - n + 1:i + 1]), min(low[i - n + 1:i + 1])
        k[i] = 50.0 if hh == ll else 100 * (close[i] - ll) / (hh - ll)
    first = next((i for i, v in enumerate(k) if v is not None), None)
    dd: Series = [None] * len(close)
    if first is not None:
        dd[first:] = sma([v for v in k[first:]], d)  # type: ignore[misc]
    return k, dd


def roc(close: list[float], n: int) -> Series:
    return [None if i < n or close[i - n] == 0 else 100 * (close[i] / close[i - n] - 1) for i in range(len(close))]


def rolling_vol(close: list[float], n: int) -> Series:
    """Stdev of log returns over n bars (per bar, not annualised)."""
    rets = [0.0] + [math.log(close[i] / close[i - 1]) for i in range(1, len(close))]
    sd = rolling_std(rets, n)
    return [None if i < n else sd[i] for i in range(len(close))]


def vwap(bars, reset_key) -> Series:
    """Session VWAP using typical price; resets when reset_key(bar) changes. None while session volume is 0."""
    out: Series = []
    key = None
    pv = vol = 0.0
    for b in bars:
        k = reset_key(b)
        if k != key:
            key, pv, vol = k, 0.0, 0.0
        pv += (b.high + b.low + b.close) / 3 * b.volume
        vol += b.volume
        out.append(pv / vol if vol > 0 else None)
    return out


def zscore(x: list[float], n: int) -> Series:
    m, sd = sma(x, n), rolling_std(x, n)
    return [None if a is None or not s else (v - a) / s for v, a, s in zip(x, m, sd, strict=True)]


def supertrend(high: list[float], low: list[float], close: list[float], n: int = 10, mult: float = 3.0) -> tuple[Series, list[int]]:
    """(line, direction) with direction +1 up-trend / -1 down-trend / 0 warmup."""
    a = atr(high, low, close, n)
    line: Series = [None] * len(close)
    direction = [0] * len(close)
    fu = fl = None
    for i in range(len(close)):
        if a[i] is None:
            continue
        mid = (high[i] + low[i]) / 2
        bu, bl = mid + mult * a[i], mid - mult * a[i]
        fu = bu if fu is None or bu < fu or close[i - 1] > fu else fu
        fl = bl if fl is None or bl > fl or close[i - 1] < fl else fl
        prev = direction[i - 1] if i else 0
        if prev <= 0:
            direction[i] = 1 if close[i] > fu else -1
        else:
            direction[i] = -1 if close[i] < fl else 1
        line[i] = fl if direction[i] == 1 else fu
    return line, direction


def fibo_levels(
    high: list[float],
    low: list[float],
    n: int = 50,
) -> tuple[list[int], Series, Series, Series]:
    """Causal Fibonacci swing anchor over the PRIOR `n` bars (excludes bar i).

    Returns (direction, swing_high, swing_low, span):
      - direction +1 when the most recent swing high is newer than the swing low (uptrend impulse),
      - direction -1 when the most recent swing low is newer than the swing high (downtrend impulse),
      - direction  0 during warmup or flat windows (span <= 0).
    """
    size = len(high)
    direction = [0] * size
    sh_s: Series = [None] * size
    sl_s: Series = [None] * size
    span_s: Series = [None] * size
    if n < 2 or size <= n:
        return direction, sh_s, sl_s, span_s
    for i in range(n, size):
        start = i - n
        hi_val = high[start]
        lo_val = low[start]
        hi_idx = start
        lo_idx = start
        for j in range(start + 1, i):
            hv = high[j]
            lv = low[j]
            if hv >= hi_val:
                hi_val = hv
                hi_idx = j
            if lv <= lo_val:
                lo_val = lv
                lo_idx = j
        span = hi_val - lo_val
        sh_s[i] = hi_val
        sl_s[i] = lo_val
        span_s[i] = span
        if span > 0 and hi_idx != lo_idx:
            direction[i] = 1 if hi_idx > lo_idx else -1
    return direction, sh_s, sl_s, span_s
