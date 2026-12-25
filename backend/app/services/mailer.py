"""The one place the app sends email. Every message leaves as Delta Research <info@amitkumartech.in>.

Transport is server-side SMTP from settings (primary Brevo, optional Mailjet fallback). Callers pass only the
recipient and content; there is no way to change the sender. Blocking, so call it via asyncio.to_thread.
"""
from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage
from email.utils import formataddr, make_msgid

from app.core.config import settings
from app.services.email_theme import LOGO_CID, LOGO_PNG

logger = logging.getLogger(__name__)

SENDER_ADDRESS = "info@amitkumartech.in"
SENDER_NAME = "Delta Research"
SENDER = formataddr((SENDER_NAME, SENDER_ADDRESS))
TIMEOUT_SECONDS = 12


class _NotSent(Exception):
    """Failed before the server accepted any message data, so trying another provider cannot duplicate it."""


def configured() -> bool:
    return bool(settings.smtp_host)


def _providers() -> list[tuple[str, int, str, str]]:
    out = []
    for host, port, user, pw in (
        (settings.smtp_host, settings.smtp_port, settings.smtp_user, settings.smtp_password),
        (settings.smtp_fallback_host, settings.smtp_fallback_port, settings.smtp_fallback_user, settings.smtp_fallback_password),
    ):
        clean_host = (host or "").strip()
        if clean_host:
            secret = pw.get_secret_value().strip() if pw else ""
            out.append((clean_host, int(port or 587), (user or "").strip(), secret))
    return out


def build_message(
    to: str,
    subject: str,
    plain: str,
    html: str | None = None,
    images: list[tuple[str, bytes]] | None = None,
) -> EmailMessage:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = SENDER
    msg["Reply-To"] = SENDER
    msg["To"] = to
    msg["Message-ID"] = make_msgid(domain=SENDER_ADDRESS.split("@", 1)[1])
    msg.set_content(plain)
    if html:
        msg.add_alternative(html, subtype="html")
        html_part = msg.get_payload()[1]
        logo = [(LOGO_CID, LOGO_PNG)] if f"cid:{LOGO_CID}" in html else []
        for cid, png in [*logo, *(images or [])]:
            html_part.add_related(png, maintype="image", subtype="png", cid=f"<{cid}>", filename=f"{cid}.png")
    return msg


def _deliver(msg: EmailMessage, host: str, port: int, user: str, password: str) -> None:
    try:
        client = (
            smtplib.SMTP_SSL(host, port, timeout=TIMEOUT_SECONDS)
            if port == 465
            else smtplib.SMTP(host, port, timeout=TIMEOUT_SECONDS)
        )
    except (OSError, smtplib.SMTPException) as exc:
        raise _NotSent(f"connect {host}:{port}: {type(exc).__name__}") from exc
    with client:
        try:
            if port != 465 and settings.smtp_use_tls:
                client.starttls()
            if user and password:
                client.login(user, password)
        except (OSError, smtplib.SMTPException) as exc:
            raise _NotSent(f"handshake {host}: {type(exc).__name__}") from exc
        # From here check pre-DATA rejections before treating failures as ambiguous.
        try:
            refused = client.send_message(msg, from_addr=SENDER_ADDRESS)
        except (smtplib.SMTPSenderRefused, smtplib.SMTPRecipientsRefused) as exc:
            raise _NotSent(f"rejected before DATA on {host}: {type(exc).__name__} ({exc})") from exc
        except (OSError, smtplib.SMTPException) as exc:
            logger.warning("Mail delivery failed via %s:%s for %s: %s", host, port, msg["To"], exc)
            raise
        if refused:
            raise _NotSent(f"recipient refused on {host}: {refused}")
        logger.info("Email accepted by %s:%s for %s", host, port, msg["To"])


def send_mail(
    to: str,
    subject: str,
    plain: str,
    html: str | None = None,
    images: list[tuple[str, bytes]] | None = None,
) -> None:
    """Send one message. Falls back to the next provider only when the previous one never got the message."""
    providers = _providers()
    if not providers:
        raise RuntimeError("Email service is not configured (SMTP_HOST is empty).")
    msg = build_message(to, subject, plain, html, images)
    last: Exception | None = None
    for host, port, user, pw in providers:
        try:
            _deliver(msg, host, port, user, pw)
            return
        except _NotSent as exc:
            logger.warning("Mail provider %s unavailable, %s", host, exc)
            last = exc
    raise RuntimeError(f"No mail provider accepted the connection ({last}).")
