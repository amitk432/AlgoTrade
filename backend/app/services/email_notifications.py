"""Rich HTML trading & risk-action email notifications using per-user SMTP settings."""
from __future__ import annotations

import asyncio
import html
import logging
import smtplib
from datetime import UTC, datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any

from cryptography.fernet import InvalidToken

from app.core.config import settings
from app.services.delta_credentials import decrypt_secret

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30), "IST")

_EVENT_THEMES: dict[str, tuple[str, str, str]] = {
    "TRADE EXECUTED": ("#0284c7", "#e0f2fe", "#0369a1"),
    "STRADDLE EXECUTED": ("#0284c7", "#e0f2fe", "#0369a1"),
    "STOP LOSS HIT": ("#dc2626", "#fee2e2", "#b91c1c"),
    "TAKE PROFIT HIT": ("#10b981", "#d1fae5", "#047857"),
    "BREAKEVEN LOCKED": ("#0d9488", "#ccfbf1", "#0f766e"),
    "BREAKEVEN SL HIT": ("#f59e0b", "#fef3c7", "#b45309"),
    "TRAILING SL ACTIVE": ("#6366f1", "#e0e7ff", "#4338ca"),
    "TRAILING SL HIT": ("#f59e0b", "#fef3c7", "#b45309"),
    "BALANCE PROTECTION": ("#dc2626", "#fee2e2", "#b91c1c"),
    "POSITION CLOSED": ("#475569", "#f1f5f9", "#334155"),
    "SCHEDULED EXIT": ("#475569", "#f1f5f9", "#334155"),
    "ALGO ERROR": ("#dc2626", "#fee2e2", "#b91c1c"),
    "EMERGENCY STOP": ("#dc2626", "#fee2e2", "#b91c1c"),
    "TEST NOTIFICATION": ("#2563eb", "#dbeafe", "#1d4ed8"),
}


def resolve_user_smtp(account) -> dict[str, Any] | None:
    """Return decrypted SMTP config for an account if enabled & configured."""
    if account is None:
        return None
    if not getattr(account, "smtp_enabled", False):
        return None
    host = (getattr(account, "smtp_host", None) or settings.smtp_host or "").strip()
    if not host:
        return None
    port = int(getattr(account, "smtp_port", None) or settings.smtp_port or 587)
    user = (getattr(account, "smtp_user", None) or settings.smtp_user or "").strip()
    pw_enc = getattr(account, "smtp_password_encrypted", None)
    password = ""
    if pw_enc:
        try:
            password = decrypt_secret(pw_enc) or ""
        except (InvalidToken, ValueError):
            logger.warning("Could not decrypt SMTP password for user_id=%s", getattr(account, "id", None))
            return None
    elif settings.smtp_password:
        password = settings.smtp_password.get_secret_value()
    from_addr = (getattr(account, "smtp_from", None) or settings.smtp_from or user).strip()
    to_addr = (getattr(account, "smtp_to", None) or getattr(account, "email", None) or "").strip()
    if not to_addr:
        return None
    use_tls = bool(getattr(account, "smtp_use_tls", True))
    return {
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "from_addr": from_addr or to_addr,
        "to_addr": to_addr,
        "use_tls": use_tls,
    }


def _fmt_money(val: float | None, *, signed: bool = False) -> str:
    if val is None:
        return "—"
    if signed:
        sign = "+" if val > 0 else ("-" if val < 0 else "")
        return f"{sign}${abs(val):,.2f}"
    return f"${val:,.2f}"


def build_action_email(
    *,
    event_type: str,
    title: str,
    subtitle: str,
    mode: str = "LIVE",
    pnl_usd: float | None = None,
    fees_usd: float | None = None,
    peak_pnl_usd: float | None = None,
    floor_pnl_usd: float | None = None,
    spot_usd: float | None = None,
    details: dict[str, Any] | None = None,
    account_name: str = "Trader",
) -> tuple[str, str, str]:
    """Build (subject, plain_text, rich_html) for a trading/risk event."""
    now_ist = datetime.now(UTC).astimezone(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    accent, pill_bg, pill_fg = _EVENT_THEMES.get(event_type.upper(), ("#2563eb", "#dbeafe", "#1d4ed8"))
    pnl_color = "#10b981" if (pnl_usd or 0) > 0 else ("#ef4444" if (pnl_usd or 0) < 0 else "#64748b")
    subject = f"[Delta Research · {mode.upper()}] {event_type}: {title}"

    rows = details or {}
    text_lines = [
        f"Delta Research — {event_type} ({mode.upper()})",
        f"Time: {now_ist}",
        f"Account: {account_name}",
        f"Event: {title}",
        subtitle,
        "",
    ]
    if pnl_usd is not None:
        text_lines.append(f"P&L: {_fmt_money(pnl_usd, signed=True)}")
    if fees_usd is not None:
        text_lines.append(f"Est. Fees: {_fmt_money(fees_usd)}")
    if peak_pnl_usd is not None:
        text_lines.append(f"Peak P&L: {_fmt_money(peak_pnl_usd, signed=True)}")
    if floor_pnl_usd is not None:
        text_lines.append(f"Locked Floor: {_fmt_money(floor_pnl_usd, signed=True)}")
    if spot_usd is not None:
        text_lines.append(f"BTC Spot: ${spot_usd:,.2f}")
    for k, v in rows.items():
        text_lines.append(f"{k}: {v}")
    plain = "\n".join(text_lines)

    # Visual progress bar graphic (normalized -50..+50 or dynamic range)
    bar_html = ""
    if pnl_usd is not None:
        pct = max(4, min(96, int(50 + max(-50.0, min(50.0, pnl_usd)))))
        bar_html = f"""
        <tr><td style="padding:14px 24px 6px 24px;">
          <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:6px;">
            P&amp;L &amp; Risk Position Gauge
          </div>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#e2e8f0;border-radius:999px;height:10px;overflow:hidden;">
            <tr>
              <td width="{pct}%" style="background:{pnl_color};height:10px;border-radius:999px;"></td>
              <td width="{100 - pct}%" style="height:10px;"></td>
            </tr>
          </table>
        </td></tr>
        """

    detail_rows_html = "".join(
        f"""
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:13px;width:38%;">{html.escape(str(k))}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;">{html.escape(str(v))}</td>
        </tr>
        """
        for k, v in rows.items()
    )

    kpi_cards = f"""
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:8px 0;">
      <tr>
        <td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Combined P&amp;L</div>
          <div style="font-size:18px;font-weight:700;color:{pnl_color};margin-top:4px;">{_fmt_money(pnl_usd, signed=True)}</div>
        </td>
        <td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Locked Floor</div>
          <div style="font-size:18px;font-weight:700;color:#0f172a;margin-top:4px;">{_fmt_money(floor_pnl_usd, signed=True)}</div>
        </td>
        <td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Peak P&amp;L</div>
          <div style="font-size:18px;font-weight:700;color:#10b981;margin-top:4px;">{_fmt_money(peak_pnl_usd, signed=True)}</div>
        </td>
        <td width="25%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">BTC Spot</div>
          <div style="font-size:18px;font-weight:700;color:#0f172a;margin-top:4px;">{"$" + f"{spot_usd:,.0f}" if spot_usd else "—"}</div>
        </td>
      </tr>
    </table>
    """

    html_body = f"""<!DOCTYPE html>
<html><body style="margin:0;padding:24px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;box-shadow:0 6px 24px rgba(15,23,42,0.08);">
  <tr>
    <td style="background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);padding:20px 24px;color:#ffffff;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <div style="font-size:16px;font-weight:700;letter-spacing:-0.01em;">&#9650; Delta Research Terminal</div>
            <div style="font-size:12px;color:#94a3b8;margin-top:2px;">Automated Execution &amp; Portfolio Risk Alert · {html.escape(account_name)}</div>
          </td>
          <td align="right">
            <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:{pill_bg};color:{pill_fg};font-size:11px;font-weight:700;letter-spacing:0.04em;">
              {html.escape(event_type.upper())}
            </span>
          </td>
        </tr>
      </table>
    </td>
  </tr>
  <tr><td style="height:4px;background:{accent};"></td></tr>
  <tr>
    <td style="padding:20px 24px 10px 24px;">
      <div style="font-size:18px;font-weight:700;color:#0f172a;">{html.escape(title)}</div>
      <div style="font-size:13px;color:#475569;margin-top:4px;line-height:1.5;">{html.escape(subtitle)}</div>
      <div style="font-size:11px;color:#94a3b8;margin-top:6px;">{html.escape(now_ist)} · Mode: <strong>{html.escape(mode.upper())}</strong>{f" · Est. Fees: <strong>{_fmt_money(fees_usd)}</strong>" if fees_usd is not None else ""}</div>
    </td>
  </tr>
  <tr><td style="padding:8px 16px;">{kpi_cards}</td></tr>
  {bar_html}
  {f'<tr><td style="padding:14px 24px 20px 24px;"><table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;border-collapse:collapse;">{detail_rows_html}</table></td></tr>' if detail_rows_html else ""}
  <tr>
    <td style="background:#f8fafc;padding:12px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Sent automatically by Delta Research · Manage SMTP &amp; notification preferences in Profile Settings.
    </td>
  </tr>
</table>
</body></html>"""
    return subject, plain, html_body


def _send_email_sync(cfg: dict[str, Any], subject: str, plain: str, html_body: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = cfg["from_addr"]
    msg["To"] = cfg["to_addr"]
    msg.set_content(plain)
    msg.add_alternative(html_body, subtype="html")
    if cfg["port"] == 465:
        with smtplib.SMTP_SSL(cfg["host"], cfg["port"], timeout=12) as client:
            if cfg["user"] and cfg["password"]:
                client.login(cfg["user"], cfg["password"])
            client.send_message(msg)
    else:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=12) as client:
            if cfg["use_tls"]:
                client.starttls()
            if cfg["user"] and cfg["password"]:
                client.login(cfg["user"], cfg["password"])
            client.send_message(msg)


async def send_action_email(
    account,
    *,
    event_type: str,
    title: str,
    subtitle: str,
    mode: str = "LIVE",
    pnl_usd: float | None = None,
    fees_usd: float | None = None,
    peak_pnl_usd: float | None = None,
    floor_pnl_usd: float | None = None,
    spot_usd: float | None = None,
    details: dict[str, Any] | None = None,
    raise_on_error: bool = False,
) -> bool:
    cfg = resolve_user_smtp(account)
    if cfg is None:
        return False
    subject, plain, html_body = build_action_email(
        event_type=event_type,
        title=title,
        subtitle=subtitle,
        mode=mode,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        details=details,
        account_name=getattr(account, "name", None) or getattr(account, "email", "Trader"),
    )
    try:
        await asyncio.to_thread(_send_email_sync, cfg, subject, plain, html_body)
        return True
    except Exception as exc:
        logger.warning("Action email failed (%s) for user_id=%s: %s", event_type, getattr(account, "id", None), exc)
        if raise_on_error:
            raise
        return False


def fire_action_email(account, **kwargs) -> None:
    """Schedule non-blocking action email on the running event loop without delaying trade execution."""
    if resolve_user_smtp(account) is None:
        return
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(send_action_email(account, **kwargs))
    except RuntimeError:
        pass
