"""High-DPI pure-Python PNG payoff curve generator for responsive trading emails.

Renders smooth 2x supersampled PNG charts (downsampled with 2x2 box filtering for
anti-aliased curves and edges) using only Python's standard library (`zlib`, `struct`, `math`).
Bar charts and P&L waterfalls are rendered in native crisp HTML/CSS directly inside
`email_notifications.py` so labels never pixelate on Retina or mobile screens.
"""

from __future__ import annotations

import math
import re
import struct
import zlib
from typing import Any


class _Canvas2x:
    """2x supersampled RGB canvas that downsamples cleanly 2x2 for crisp anti-aliasing."""

    def __init__(self, width: int, height: int, bg: tuple[int, int, int] = (255, 255, 255)) -> None:
        self.out_w = width
        self.out_h = height
        self.w = width * 2
        self.h = height * 2
        r, g, b = bg
        self.buf = bytearray([r, g, b] * (self.w * self.h))

    def blend_px(self, x: int, y: int, color: tuple[int, int, int], alpha: float = 1.0) -> None:
        if x < 0 or y < 0 or x >= self.w or y >= self.h or alpha <= 0:
            return
        idx = (y * self.w + x) * 3
        if alpha >= 0.999:
            self.buf[idx] = color[0]
            self.buf[idx + 1] = color[1]
            self.buf[idx + 2] = color[2]
        else:
            inv = 1.0 - alpha
            self.buf[idx] = int(self.buf[idx] * inv + color[0] * alpha)
            self.buf[idx + 1] = int(self.buf[idx + 1] * inv + color[1] * alpha)
            self.buf[idx + 2] = int(self.buf[idx + 2] * inv + color[2] * alpha)

    def fill_rect(self, x0: int, y0: int, x1: int, y1: int, color: tuple[int, int, int], alpha: float = 1.0) -> None:
        xa = max(0, min(x0, x1))
        xb = min(self.w, max(x0, x1))
        ya = max(0, min(y0, y1))
        yb = min(self.h, max(y0, y1))
        for y in range(ya, yb):
            for x in range(xa, xb):
                self.blend_px(x, y, color, alpha)

    def draw_circle(self, cx: int, cy: int, radius: int, color: tuple[int, int, int]) -> None:
        r2 = radius * radius
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                if dx * dx + dy * dy <= r2:
                    self.blend_px(cx + dx, cy + dy, color)

    def draw_line(
        self,
        x0: float,
        y0: float,
        x1: float,
        y1: float,
        color: tuple[int, int, int],
        width: float = 2.0,
        dashed: bool = False,
    ) -> None:
        dx = x1 - x0
        dy = y1 - y0
        steps = max(1, int(math.hypot(dx, dy)))
        radius = max(0.8, width / 2.0)
        r_int = math.ceil(radius)
        for i in range(steps + 1):
            if dashed and (i // 14) % 2 == 1:
                continue
            t = i / steps
            px = x0 + dx * t
            py = y0 + dy * t
            ix, iy = round(px), round(py)
            for oy in range(-r_int, r_int + 1):
                for ox in range(-r_int, r_int + 1):
                    d = math.hypot(ix + ox - px, iy + oy - py)
                    if d <= radius + 0.5:
                        alpha = max(0.0, min(1.0, radius + 0.5 - d))
                        self.blend_px(ix + ox, iy + oy, color, alpha)

    def to_png(self) -> bytes:
        def chunk(tag: bytes, payload: bytes) -> bytes:
            return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)

        raw = bytearray()
        in_stride = self.w * 3
        buf = self.buf
        for oy in range(self.out_h):
            raw.append(0)
            r0 = (oy * 2) * in_stride
            r1 = r0 + in_stride
            for ox in range(self.out_w):
                c0 = ox * 6
                i00, i01 = r0 + c0, r0 + c0 + 3
                i10, i11 = r1 + c0, r1 + c0 + 3
                raw.append((buf[i00] + buf[i01] + buf[i10] + buf[i11]) >> 2)
                raw.append((buf[i00 + 1] + buf[i01 + 1] + buf[i10 + 1] + buf[i11 + 1]) >> 2)
                raw.append((buf[i00 + 2] + buf[i01 + 2] + buf[i10 + 2] + buf[i11 + 2]) >> 2)
        ihdr = struct.pack(">IIBBBBB", self.out_w, self.out_h, 8, 2, 0, 0, 0)
        idat = zlib.compress(bytes(raw), level=6)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _compute_expiry_breakevens(xs: list[float], ys: list[float]) -> list[float]:
    """Return interpolated spot prices where expiry payoff crosses zero."""
    bes: list[float] = []
    for i in range(len(xs) - 1):
        y0, y1 = ys[i], ys[i + 1]
        if (y0 < 0 <= y1) or (y0 > 0 >= y1):
            frac = abs(y0) / (abs(y0) + abs(y1)) if (abs(y0) + abs(y1)) > 0 else 0.5
            bes.append(round(xs[i] + (xs[i + 1] - xs[i]) * frac, 2))
    return bes


def payoff_chart_metadata(
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
) -> dict[str, Any] | None:
    """Compute breakevens, max expiry profit, and -4%..+4% spot range for HTML legend + PNG."""
    if not positions or not spot_usd or spot_usd <= 0:
        return None
    parsed: list[tuple[str, float, float, float, float]] = []
    futures_legs: list[tuple[float, float, float, float]] = []
    for p in positions:
        sym = str(p.get("symbol") or p.get("product_symbol") or "").upper()
        sz = float(p.get("size") or 0)
        if sz == 0:
            continue
        ep = float(p.get("entry_price") or 0)
        cv = float(p.get("contract_value") or 0.001)
        m = re.match(r"^([CP])-(BTC|XAUT)-(\d+(?:\.\d+)?)-", sym)
        if m:
            parsed.append((m.group(1), float(m.group(3)), sz, ep, cv))
        elif str(p.get("contract_type") or "").endswith("futures") or sym in {"BTCUSD", "XAUTUSD", "XAUUSD"}:
            futures_legs.append((sz, ep, cv, float(p.get("unrealized_pnl_usd") or 0)))
    if not parsed and not futures_legs:
        return None

    s_min = spot_usd * 0.96
    s_max = spot_usd * 1.04
    n_pts = 160
    xs = [s_min + (s_max - s_min) * i / n_pts for i in range(n_pts + 1)]
    ys = []
    for s in xs:
        val = 0.0
        for opt_type, strike, sz, entry_px, cv in parsed:
            intr = max(0.0, s - strike) if opt_type == "C" else max(0.0, strike - s)
            val += ((entry_px - intr) if sz < 0 else (intr - entry_px)) * abs(sz) * cv
        for sz, _ep, cv, upnl in futures_legs:
            val += upnl + sz * cv * (s - spot_usd)
        ys.append(val)

    return {
        "parsed": parsed,
        "futures_legs": futures_legs,
        "xs": xs,
        "ys": ys,
        "s_min": s_min,
        "s_max": s_max,
        "spot_usd": spot_usd,
        "max_pnl": round(max(ys), 2),
        "min_pnl": round(min(ys), 2),
        "breakevens": _compute_expiry_breakevens(xs, ys),
    }


def render_payoff_chart(
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
    *,
    asset: str = "BTC",
    floor_usd: float | None = None,
    target_usd: float | None = None,
) -> bytes | None:
    """Render a crisp 2x anti-aliased payoff curve without pixelated bitmap text."""
    meta = payoff_chart_metadata(positions, spot_usd)
    if meta is None:
        return None

    xs = meta["xs"]
    ys = meta["ys"]
    s_min = meta["s_min"]
    s_max = meta["s_max"]
    spot = meta["spot_usd"]

    w, h = 760, 210
    c = _Canvas2x(w, h, bg=(255, 255, 255))
    pad_l, pad_r, pad_t, pad_b = 20 * 2, 20 * 2, 16 * 2, 16 * 2
    plot_w = c.w - pad_l - pad_r
    plot_h = c.h - pad_t - pad_b

    all_y = list(ys) + [0.0]
    if floor_usd is not None:
        all_y.append(floor_usd)
    if target_usd is not None:
        all_y.append(target_usd)
    y_min = min(all_y)
    y_max = max(all_y)
    span = max(5.0, y_max - y_min)
    y_min -= span * 0.12
    y_max += span * 0.14

    def tx(s: float) -> float:
        return pad_l + ((s - s_min) / (s_max - s_min)) * plot_w

    def ty(y: float) -> float:
        return pad_t + (1.0 - (y - y_min) / (y_max - y_min)) * plot_h

    # Subtle background plot frame & horizontal gridlines
    for frac in (0.0, 0.25, 0.5, 0.75, 1.0):
        gy = pad_t + plot_h * frac
        c.draw_line(pad_l, gy, c.w - pad_r, gy, (241, 245, 249), width=2.0)

    # Vertical spot gridlines at -4%, -2%, 0%, +2%, +4%
    for pct in (-4, -2, 0, 2, 4):
        gx = tx(spot * (1.0 + pct / 100.0))
        c.draw_line(gx, pad_t, gx, c.h - pad_b, (241, 245, 249), width=2.0)

    # Shaded profit/loss fill under payoff curve
    zero_y = ty(0.0)
    for i in range(len(xs) - 1):
        x0, x1 = round(tx(xs[i])), round(tx(xs[i + 1]))
        ym = (ys[i] + ys[i + 1]) * 0.5
        py = round(ty(ym))
        if ym >= 0:
            c.fill_rect(x0, py, max(x0 + 1, x1), round(zero_y), (16, 185, 129), alpha=0.16)
        else:
            c.fill_rect(x0, round(zero_y), max(x0 + 1, x1), py, (239, 68, 68), alpha=0.14)

    # Zero axis
    c.draw_line(pad_l, zero_y, c.w - pad_r, zero_y, (148, 163, 184), width=2.5)

    # Hard SL / Floor & TP dashed reference lines
    if floor_usd is not None and y_min <= floor_usd <= y_max:
        c.draw_line(pad_l, ty(floor_usd), c.w - pad_r, ty(floor_usd), (245, 158, 11), width=3.0, dashed=True)
    if target_usd is not None and y_min <= target_usd <= y_max:
        c.draw_line(pad_l, ty(target_usd), c.w - pad_r, ty(target_usd), (16, 185, 129), width=3.0, dashed=True)

    # Payoff polyline
    for i in range(len(xs) - 1):
        x0, y0 = tx(xs[i]), ty(ys[i])
        x1, y1 = tx(xs[i + 1]), ty(ys[i + 1])
        col = (5, 150, 105) if (ys[i] + ys[i + 1]) >= 0 else (220, 38, 38)
        c.draw_line(x0, y0, x1, y1, col, width=5.5)

    # Current Spot vertical indicator + crisp dot
    sx = tx(spot)
    mid_y = ty(ys[len(ys) // 2])
    c.draw_line(sx, pad_t, sx, c.h - pad_b, (37, 99, 235), width=3.5, dashed=True)
    c.draw_circle(round(sx), round(mid_y), 9, (255, 255, 255))
    c.draw_circle(round(sx), round(mid_y), 6, (37, 99, 235))

    return c.to_png()


def render_lifecycle_chart(
    *,
    pnl_usd: float | None,
    fees_usd: float | None = None,
    peak_pnl_usd: float | None = None,
    floor_pnl_usd: float | None = None,
    title: str = "TRADE P&L BREAKDOWN",
) -> bytes | None:
    """Kept for test/backwards compatibility; crisp HTML/CSS infographic bars replace PNG bar charts."""
    vals = [v for v in (pnl_usd, fees_usd, peak_pnl_usd, floor_pnl_usd) if v is not None]
    if len(vals) < 2:
        return None
    w, h = 760, 120
    c = _Canvas2x(w, h, bg=(255, 255, 255))
    c.draw_line(40, c.h // 2, c.w - 40, c.h // 2, (226, 232, 240), width=2.0)
    return c.to_png()


def render_digest_chart(
    today_stats: dict[str, Any],
    yesterday_stats: dict[str, Any],
    open_upnl: float = 0.0,
) -> bytes | None:
    """Kept for test/backwards compatibility; crisp HTML/CSS grouped bars replace PNG bar charts."""
    w, h = 760, 120
    c = _Canvas2x(w, h, bg=(255, 255, 255))
    c.draw_line(40, c.h // 2, c.w - 40, c.h // 2, (226, 232, 240), width=2.0)
    return c.to_png()
