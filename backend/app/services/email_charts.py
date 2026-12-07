"""Lightweight pure-Python PNG chart generator for responsive trading & digest emails.

Produces crisp RGBA/RGB PNG bytes using only Python's standard library (`zlib`, `struct`, `math`)
so emails can embed charts via standard MIME Content-ID (`cid:...`) images without requiring
matplotlib, Pillow, or external image-hosting URLs.
"""

from __future__ import annotations

import math
import re
import struct
import zlib
from typing import Any

# 5x7 crisp bitmap glyphs for chart labels, axes, and legends
_FONT_5X7: dict[str, tuple[str, ...]] = {
    "0": ("01110", "10001", "10011", "10101", "11001", "10001", "01110"),
    "1": ("00100", "01100", "00100", "00100", "00100", "00100", "01110"),
    "2": ("01110", "10001", "00001", "00110", "01000", "10000", "11111"),
    "3": ("11110", "00001", "00001", "01110", "00001", "00001", "11110"),
    "4": ("00010", "00110", "01010", "10010", "11111", "00010", "00010"),
    "5": ("11111", "10000", "11110", "00001", "00001", "10001", "01110"),
    "6": ("00110", "01000", "10000", "11110", "10001", "10001", "01110"),
    "7": ("11111", "00001", "00010", "00100", "01000", "01000", "01000"),
    "8": ("01110", "10001", "10001", "01110", "10001", "10001", "01110"),
    "9": ("01110", "10001", "10001", "01111", "00001", "00010", "01100"),
    "A": ("01110", "10001", "10001", "11111", "10001", "10001", "10001"),
    "B": ("11110", "10001", "10001", "11110", "10001", "10001", "11110"),
    "C": ("01110", "10001", "10000", "10000", "10000", "10001", "01110"),
    "D": ("11100", "10010", "10001", "10001", "10001", "10010", "11100"),
    "E": ("11111", "10000", "10000", "11110", "10000", "10000", "11111"),
    "F": ("11111", "10000", "10000", "11110", "10000", "10000", "10000"),
    "G": ("01110", "10001", "10000", "10111", "10001", "10001", "01110"),
    "H": ("10001", "10001", "10001", "11111", "10001", "10001", "10001"),
    "I": ("01110", "00100", "00100", "00100", "00100", "00100", "01110"),
    "K": ("10001", "10010", "10100", "11000", "10100", "10010", "10001"),
    "L": ("10000", "10000", "10000", "10000", "10000", "10000", "11111"),
    "M": ("10001", "11011", "10101", "10101", "10001", "10001", "10001"),
    "N": ("10001", "11001", "10101", "10011", "10001", "10001", "10001"),
    "O": ("01110", "10001", "10001", "10001", "10001", "10001", "01110"),
    "P": ("11110", "10001", "10001", "11110", "10000", "10000", "10000"),
    "R": ("11110", "10001", "10001", "11110", "10100", "10010", "10001"),
    "S": ("01111", "10000", "10000", "01110", "00001", "00001", "11110"),
    "T": ("11111", "00100", "00100", "00100", "00100", "00100", "00100"),
    "U": ("10001", "10001", "10001", "10001", "10001", "10001", "01110"),
    "V": ("10001", "10001", "10001", "10001", "10001", "01010", "00100"),
    "W": ("10001", "10001", "10001", "10101", "10101", "11011", "10001"),
    "X": ("10001", "10001", "01010", "00100", "01010", "10001", "10001"),
    "Y": ("10001", "10001", "01010", "00100", "00100", "00100", "00100"),
    "$": ("00100", "01111", "10100", "01110", "00101", "11110", "00100"),
    "+": ("00000", "00100", "00100", "11111", "00100", "00100", "00000"),
    "-": ("00000", "00000", "00000", "11111", "00000", "00000", "00000"),
    ".": ("00000", "00000", "00000", "00000", "00000", "01100", "01100"),
    ",": ("00000", "00000", "00000", "00000", "00100", "00100", "01000"),
    ":": ("00000", "01100", "01100", "00000", "01100", "01100", "00000"),
    "/": ("00001", "00010", "00010", "00100", "01000", "01000", "10000"),
    "%": ("11001", "11010", "00010", "00100", "01000", "01011", "10011"),
    "(": ("00010", "00100", "01000", "01000", "01000", "00100", "00010"),
    ")": ("01000", "00100", "00010", "00010", "00010", "00100", "01000"),
    "&": ("01100", "10010", "10100", "01000", "10101", "10010", "01101"),
    " ": ("00000", "00000", "00000", "00000", "00000", "00000", "00000"),
}


class _Canvas:
    def __init__(self, width: int, height: int, bg: tuple[int, int, int] = (255, 255, 255)) -> None:
        self.w = width
        self.h = height
        r, g, b = bg
        self.buf = bytearray([r, g, b] * (width * height))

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

    def draw_line(self, x0: float, y0: float, x1: float, y1: float, color: tuple[int, int, int], width: float = 2.0, dashed: bool = False) -> None:
        dx = x1 - x0
        dy = y1 - y0
        steps = max(1, int(math.hypot(dx, dy) * 2))
        radius = max(0.6, width / 2.0)
        for i in range(steps + 1):
            if dashed and (i // 10) % 2 == 1:
                continue
            t = i / steps
            px = x0 + dx * t
            py = y0 + dy * t
            ix, iy = round(px), round(py)
            r_int = math.ceil(radius)
            for oy in range(-r_int, r_int + 1):
                for ox in range(-r_int, r_int + 1):
                    d = math.hypot(ix + ox - px, iy + oy - py)
                    if d <= radius + 0.5:
                        alpha = max(0.0, min(1.0, radius + 0.5 - d))
                        self.blend_px(ix + ox, iy + oy, color, alpha)

    def draw_text(self, x: int, y: int, text: str, color: tuple[int, int, int], scale: int = 2, align: str = "left") -> None:
        s = text.upper()
        total_w = len(s) * (6 * scale) - scale
        sx = x if align == "left" else (x - total_w if align == "right" else x - total_w // 2)
        for ch in s:
            glyph = _FONT_5X7.get(ch, _FONT_5X7[" "])
            for row_i, row in enumerate(glyph):
                for col_i, bit in enumerate(row):
                    if bit == "1":
                        self.fill_rect(
                            sx + col_i * scale,
                            y + row_i * scale,
                            sx + (col_i + 1) * scale,
                            y + (row_i + 1) * scale,
                            color,
                        )
            sx += 6 * scale

    def to_png(self) -> bytes:
        def chunk(tag: bytes, payload: bytes) -> bytes:
            return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)

        raw = bytearray()
        stride = self.w * 3
        for y in range(self.h):
            raw.append(0)
            start = y * stride
            raw.extend(self.buf[start : start + stride])
        ihdr = struct.pack(">IIBBBBB", self.w, self.h, 8, 2, 0, 0, 0)
        idat = zlib.compress(bytes(raw), level=6)
        return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def _fmt_short_money(v: float) -> str:
    sign = "+" if v > 0 else ("-" if v < 0 else "")
    av = abs(v)
    if av >= 1000:
        return f"{sign}${av:,.0f}"
    return f"{sign}${av:.2f}" if av < 100 else f"{sign}${av:.0f}"


def _fmt_spot_label(v: float) -> str:
    return f"${v:,.0f}" if v >= 1000 else f"${v:,.1f}"


def render_payoff_chart(
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
    *,
    asset: str = "BTC",
    floor_usd: float | None = None,
    target_usd: float | None = None,
) -> bytes | None:
    """Render an option payoff curve vs underlying spot (Entry / Open Trade emails)."""
    if not positions or not spot_usd or spot_usd <= 0:
        return None
    parsed: list[tuple[str, float, float, float, float]] = []
    for p in positions:
        sym = str(p.get("symbol") or "").upper()
        m = re.match(r"^([CP])-(BTC|XAUT)-(\d+)-", sym)
        if not m:
            continue
        parsed.append((
            m.group(1),
            float(m.group(3)),
            float(p.get("size") or 0),
            float(p.get("entry_price") or 0),
            float(p.get("contract_value") or 0.001),
        ))
    if not parsed:
        return None

    w, h = 680, 260
    pad_l, pad_r, pad_t, pad_b = 72, 24, 38, 42
    plot_w = w - pad_l - pad_r
    plot_h = h - pad_t - pad_b

    s_min = spot_usd * 0.96
    s_max = spot_usd * 1.04
    n_pts = 80
    xs = [s_min + (s_max - s_min) * i / n_pts for i in range(n_pts + 1)]

    exp_ys: list[float] = []
    for s in xs:
        val = 0.0
        for opt_type, strike, sz, entry_px, cv in parsed:
            intr = max(0.0, s - strike) if opt_type == "C" else max(0.0, strike - s)
            val += ((entry_px - intr) if sz < 0 else (intr - entry_px)) * abs(sz) * cv
        exp_ys.append(val)

    all_y = list(exp_ys) + [0.0]
    if floor_usd is not None:
        all_y.append(floor_usd)
    if target_usd is not None:
        all_y.append(target_usd)
    y_min = min(all_y)
    y_max = max(all_y)
    span = max(5.0, y_max - y_min)
    y_min -= span * 0.12
    y_max += span * 0.14

    def tx(s: float) -> int:
        return round(pad_l + ((s - s_min) / (s_max - s_min)) * plot_w)

    def ty(y: float) -> int:
        return round(pad_t + (1.0 - (y - y_min) / (y_max - y_min)) * plot_h)

    c = _Canvas(w, h, bg=(255, 255, 255))
    c.draw_text(pad_l, 12, f"{asset} PAYOFF AT EXPIRY VS SPOT", (15, 23, 42), scale=2)
    c.draw_text(w - pad_r, 14, f"SPOT {_fmt_spot_label(spot_usd)}", (37, 99, 235), scale=1, align="right")

    # Subtle grid
    zero_y = ty(0.0)
    for frac in (0.0, 0.25, 0.5, 0.75, 1.0):
        gv = y_min + (y_max - y_min) * frac
        gy = ty(gv)
        c.draw_line(pad_l, gy, w - pad_r, gy, (226, 232, 240), width=1.0)
        c.draw_text(pad_l - 6, gy - 4, _fmt_short_money(gv), (100, 116, 139), scale=1, align="right")

    # Zero axis
    c.draw_line(pad_l, zero_y, w - pad_r, zero_y, (100, 116, 139), width=1.5)

    # Shaded profit/loss region relative to zero_y
    for i in range(n_pts):
        x0, x1 = tx(xs[i]), tx(xs[i + 1])
        ym = (exp_ys[i] + exp_ys[i + 1]) * 0.5
        py = ty(ym)
        if ym >= 0:
            c.fill_rect(x0, py, max(x0 + 1, x1), zero_y, (16, 185, 129), alpha=0.14)
        else:
            c.fill_rect(x0, zero_y, max(x0 + 1, x1), py, (239, 68, 68), alpha=0.14)

    # Optional SL floor & TP target dashed lines
    if floor_usd is not None and y_min <= floor_usd <= y_max:
        fy = ty(floor_usd)
        c.draw_line(pad_l, fy, w - pad_r, fy, (245, 158, 11), width=1.5, dashed=True)
        c.draw_text(w - pad_r - 6, fy + 4, f"FLOOR {_fmt_short_money(floor_usd)}", (180, 83, 9), scale=1, align="right")
    if target_usd is not None and y_min <= target_usd <= y_max:
        ty_p = ty(target_usd)
        c.draw_line(pad_l, ty_p, w - pad_r, ty_p, (16, 185, 129), width=1.5, dashed=True)
        c.draw_text(w - pad_r - 6, ty_p - 10, f"TP {_fmt_short_money(target_usd)}", (4, 120, 87), scale=1, align="right")

    # Payoff polyline
    for i in range(n_pts):
        x0, y0 = tx(xs[i]), ty(exp_ys[i])
        x1, y1 = tx(xs[i + 1]), ty(exp_ys[i + 1])
        seg_col = (4, 120, 87) if (exp_ys[i] + exp_ys[i + 1]) >= 0 else (185, 28, 28)
        c.draw_line(x0, y0, x1, y1, seg_col, width=2.8)

    # Spot marker
    sx = tx(spot_usd)
    c.draw_line(sx, pad_t, sx, h - pad_b, (37, 99, 235), width=2.0, dashed=True)
    c.draw_circle(sx, ty(exp_ys[n_pts // 2]), 4, (37, 99, 235))

    # X-axis ticks
    for pct in (-4, -2, 0, 2, 4):
        sv = spot_usd * (1.0 + pct / 100.0)
        xp = tx(sv)
        c.draw_text(xp, h - pad_b + 8, f"{pct:+d}%", (71, 85, 105), scale=1, align="center")
        c.draw_text(xp, h - pad_b + 20, _fmt_spot_label(sv), (148, 163, 184), scale=1, align="center")

    return c.to_png()


def render_lifecycle_chart(
    *,
    pnl_usd: float | None,
    fees_usd: float | None = None,
    peak_pnl_usd: float | None = None,
    floor_pnl_usd: float | None = None,
    title: str = "TRADE P&L BREAKDOWN",
) -> bytes | None:
    """Render a clean horizontal comparison bar chart for Exit / Protection emails."""
    bars: list[tuple[str, float, tuple[int, int, int]]] = []
    if peak_pnl_usd is not None:
        bars.append(("PEAK P&L", peak_pnl_usd, (16, 185, 129)))
    if floor_pnl_usd is not None:
        bars.append(("LOCKED FLOOR", floor_pnl_usd, (245, 158, 11) if floor_pnl_usd >= 0 else (239, 68, 68)))
    if pnl_usd is not None:
        bars.append(("GROSS P&L", pnl_usd, (37, 99, 235) if pnl_usd >= 0 else (239, 68, 68)))
    if fees_usd is not None and fees_usd > 0:
        bars.append(("EST. FEES", -abs(fees_usd), (100, 116, 139)))
    if pnl_usd is not None and fees_usd is not None:
        net = round(pnl_usd - fees_usd, 2)
        bars.append(("NET P&L", net, (4, 120, 87) if net >= 0 else (185, 28, 28)))
    if len(bars) < 2:
        return None

    w = 680
    row_h = 34
    pad_l, pad_r, pad_t, pad_b = 128, 92, 38, 22
    h = pad_t + pad_b + len(bars) * row_h

    vals = [b[1] for b in bars] + [0.0]
    v_min = min(vals)
    v_max = max(vals)
    span = max(5.0, v_max - v_min)
    v_min -= span * 0.12
    v_max += span * 0.12
    plot_w = w - pad_l - pad_r

    def tx(v: float) -> int:
        return round(pad_l + ((v - v_min) / (v_max - v_min)) * plot_w)

    c = _Canvas(w, h, bg=(255, 255, 255))
    c.draw_text(16, 12, title, (15, 23, 42), scale=2)

    zx = tx(0.0)
    c.draw_line(zx, pad_t - 4, zx, h - pad_b + 4, (148, 163, 184), width=1.5)

    for idx, (lbl, val, col) in enumerate(bars):
        yc = pad_t + idx * row_h + row_h // 2
        c.draw_text(pad_l - 10, yc - 3, lbl, (51, 65, 85), scale=1, align="right")
        vx = tx(val)
        x_a, x_b = (zx, max(zx + 3, vx)) if val >= 0 else (min(zx - 3, vx), zx)
        c.fill_rect(x_a, yc - 9, x_b, yc + 9, col)
        c.draw_text(w - 14, yc - 3, _fmt_short_money(val), col, scale=1, align="right")

    return c.to_png()


def render_digest_chart(
    today_stats: dict[str, Any],
    yesterday_stats: dict[str, Any],
    open_upnl: float = 0.0,
) -> bytes | None:
    """Render grouped Today vs Yesterday Gross/Fees/Net P&L chart for Account Digest emails."""
    bars = [
        ("YEST. GROSS", float(yesterday_stats.get("gross_pnl_usd") or 0), (148, 163, 184)),
        ("YEST. NET", float(yesterday_stats.get("net_pnl_usd") or 0), (100, 116, 139)),
        ("TODAY GROSS", float(today_stats.get("gross_pnl_usd") or 0), (59, 130, 246)),
        ("TODAY FEES", -abs(float(today_stats.get("fees_usd") or 0)), (245, 158, 11)),
        ("TODAY NET", float(today_stats.get("net_pnl_usd") or 0), (16, 185, 129) if float(today_stats.get("net_pnl_usd") or 0) >= 0 else (239, 68, 68)),
        ("OPEN UPNL", float(open_upnl or 0), (99, 102, 241)),
    ]
    w, h = 680, 236
    pad_l, pad_r, pad_t, pad_b = 72, 24, 38, 42
    plot_w = w - pad_l - pad_r
    plot_h = h - pad_t - pad_b

    vals = [b[1] for b in bars] + [0.0]
    v_min = min(vals)
    v_max = max(vals)
    span = max(10.0, v_max - v_min)
    v_min -= span * 0.15
    v_max += span * 0.18

    def ty(v: float) -> int:
        return round(pad_t + (1.0 - (v - v_min) / (v_max - v_min)) * plot_h)

    c = _Canvas(w, h, bg=(255, 255, 255))
    c.draw_text(pad_l, 12, "TODAY VS YESTERDAY P&L & OPEN EXPOSURE", (15, 23, 42), scale=2)

    for frac in (0.0, 0.5, 1.0):
        gv = v_min + (v_max - v_min) * frac
        gy = ty(gv)
        c.draw_line(pad_l, gy, w - pad_r, gy, (226, 232, 240), width=1.0)
        c.draw_text(pad_l - 6, gy - 4, _fmt_short_money(gv), (100, 116, 139), scale=1, align="right")

    zy = ty(0.0)
    c.draw_line(pad_l, zy, w - pad_r, zy, (100, 116, 139), width=1.5)

    slot_w = plot_w / len(bars)
    bar_w = int(slot_w * 0.54)
    for i, (lbl, val, col) in enumerate(bars):
        cx = int(pad_l + slot_w * (i + 0.5))
        y_val = ty(val)
        ya, yb = (min(y_val, zy - 2), zy) if val >= 0 else (zy, max(y_val, zy + 2))
        c.fill_rect(cx - bar_w // 2, ya, cx + bar_w // 2, yb, col)
        val_y = ya - 12 if val >= 0 else yb + 4
        c.draw_text(cx, val_y, _fmt_short_money(val), col, scale=1, align="center")
        c.draw_text(cx, h - pad_b + 12, lbl, (71, 85, 105), scale=1, align="center")

    return c.to_png()
