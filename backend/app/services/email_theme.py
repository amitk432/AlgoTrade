"""Warm Glass email theme shared by every email the app sends.

Mirrors the web app: a warm "photo" header band with white type, frosted cards on a warm page,
ink pills, teal accent. Inline styles carry the look (Gmail/Outlook drop most <style> rules);
the <style> block only adds the mobile layout. The layout is fluid, so it fills a desktop window.
"""

from __future__ import annotations

import html
from pathlib import Path

# Tokens (same values as the web app's light theme)
INK = "#1c1a17"
MUTED = "#645d56"
LINE = "#e6ddd2"
SOFT = "#f4ede5"  # tile / track fill inside cards
CARD = "#fbf8f4"  # card surface
PAGE = "#efe7dd"  # page background
POS = "#13805a"
NEG = "#cc3b2c"
ACCENT = "#187866"
ACCENT_2 = "#d9853a"
ACCENT_3 = "#7458e8"
BAND = "#4a3426"  # header fallback when gradients are stripped
BAND_GRADIENT = "linear-gradient(135deg,#2a1e17 0%,#5b4130 48%,#a8754e 100%)"
ON_BAND = "#ffffff"
ON_BAND_MUTED = "#eadccd"
FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
NUM = "font-variant-numeric:tabular-nums;"

RESPONSIVE_CSS = """
  body { margin:0 !important; padding:0 !important; }
  @media only screen and (max-width: 700px) {
    .wrap { padding: 10px !important; }
    .px { padding-left: 14px !important; padding-right: 14px !important; }
    .band { padding: 22px 20px !important; border-radius: 22px !important; }
    .col { display: block !important; width: 100% !important; box-sizing: border-box !important; }
    .col-gap { padding: 16px 0 0 0 !important; }
    .title { font-size: 24px !important; }
    .hero-num { font-size: 32px !important; }
    .tile { width: 50% !important; }
    .card { padding: 16px !important; border-radius: 20px !important; }
  }
  @media only screen and (max-width: 340px) {
    .tile { width: 100% !important; }
    .hero-num { font-size: 28px !important; }
  }
"""


def esc(value: object) -> str:
    return html.escape(str(value))


def on_band_color(color: str) -> str:
    """Gain/loss colours tuned for the dark header band."""
    return {POS: "#8be3b9", NEG: "#ffa196"}.get(color, ON_BAND)


LOGO_CID = "brand-logo"
LOGO_PNG = (Path(__file__).parents[1] / "assets" / "logo.png").read_bytes()


def logo_html() -> str:
    """App icon and name. The icon is an attached PNG (mailer.py) because Gmail strips SVG."""
    return (
        f'<img src="cid:{LOGO_CID}" alt="" width="32" height="32" style="display:inline-block;vertical-align:middle;border:0;border-radius:8px;" />'
        f'<span style="display:inline-block;vertical-align:middle;margin-left:10px;font-size:19px;font-weight:700;'
        f'letter-spacing:-0.02em;color:{ON_BAND};">Delta</span>'
    )


def pill(text: str, *, bg: str = "#ffffff", fg: str = INK) -> str:
    return (
        f'<span style="display:inline-block;padding:5px 12px;border-radius:999px;background:{bg};color:{fg};'
        f'font-size:12px;font-weight:700;white-space:nowrap;">{esc(text)}</span>'
    )


def card(inner: str, *, title: str | None = None, aside: str = "") -> str:
    head = ""
    if title:
        head = (
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 14px 0;"><tr>'
            f'<td style="font-size:17px;font-weight:650;color:{INK};letter-spacing:-0.01em;">{esc(title)}</td>'
            f'<td align="right">{aside}</td></tr></table>'
        )
    return (
        f'<div class="card" style="background:{CARD};border:1px solid {LINE};border-radius:24px;padding:20px 22px;">'
        f"{head}{inner}</div>"
    )


def page(*, title: str, preheader: str, band: str, body_rows: str, footer: str) -> str:
    """Full HTML document. `band` is the header band's inner HTML; `body_rows` are <tr> rows."""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta name="color-scheme" content="light" />
<meta name="supported-color-schemes" content="light" />
<title>{esc(title)}</title>
<style>{RESPONSIVE_CSS}</style>
</head>
<body style="margin:0;padding:0;background:{PAGE};font-family:{FONT};color:{INK};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{PAGE}" style="background:{PAGE};">
<tr><td class="wrap" style="padding:20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;">
  <tr><td class="band" bgcolor="{BAND}" style="background:{BAND};background-image:{BAND_GRADIENT};border-radius:28px;padding:28px 32px;color:{ON_BAND};">
    {band}
  </td></tr>
  {body_rows}
  <tr><td class="px" style="padding:22px 28px 6px 28px;font-size:12px;color:{MUTED};line-height:1.6;text-align:center;">{footer}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>"""


def row(inner: str) -> str:
    """A full-width body row with the standard gutter."""
    return f'<tr><td class="px" style="padding:16px 0 0 0;">{inner}</td></tr>'


def otp_email(code: str, purpose_label: str) -> str:
    """Verification-code email in the same theme."""
    digits = "".join(
        f'<td style="padding:0 4px;"><div style="width:44px;height:56px;line-height:56px;border-radius:14px;background:{INK};'
        f'color:#ffffff;font-size:26px;font-weight:700;text-align:center;{NUM}">{esc(d)}</div></td>'
        for d in code
    )
    band = (
        f'<div>{logo_html()}</div>'
        f'<div class="title" style="margin-top:26px;font-size:30px;font-weight:700;letter-spacing:-0.03em;line-height:1.15;color:{ON_BAND};">Your verification code</div>'
        f'<div style="margin-top:8px;font-size:15px;line-height:1.55;color:{ON_BAND_MUTED};">Use this code to {esc(purpose_label)}.</div>'
    )
    body = row(card(
        f'<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px auto 18px auto;"><tr>{digits}</tr></table>'
        f'<div style="text-align:center;font-size:14px;color:{MUTED};line-height:1.6;">'
        "The code expires in 10 minutes. If you didn't ask for it, you can ignore this email.</div>"
    ))
    return page(
        title="Your Delta Research verification code",
        preheader=f"Your verification code is {code}. It expires in 10 minutes.",
        band=band,
        body_rows=body,
        footer="Delta Research · Sent because someone entered this address on the sign-in page.",
    )
