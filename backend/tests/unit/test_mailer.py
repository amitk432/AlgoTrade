"""Central mail service: fixed sender, recipient = account email, safe provider fallback, retired SMTP routes."""
import asyncio
import smtplib
from types import SimpleNamespace
from typing import ClassVar

import pytest
from fastapi import HTTPException
from pydantic import SecretStr

from app.core.config import settings
from app.services import email_notifications, mailer


class _FakeSMTP:
    instances: ClassVar[list] = []
    fail_connect: ClassVar[set] = set()
    fail_send: ClassVar[set] = set()

    def __init__(self, host, port, timeout=None):
        if host in self.fail_connect:
            raise ConnectionRefusedError(host)
        self.host, self.sent, self.login_as = host, [], None
        _FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self):
        pass

    def login(self, user, password):
        self.login_as = user

    def send_message(self, msg, from_addr=None):
        if self.host in self.fail_send:
            raise smtplib.SMTPServerDisconnected("dropped after DATA")
        self.sent.append((msg, from_addr))


@pytest.fixture
def smtp(monkeypatch):
    _FakeSMTP.instances, _FakeSMTP.fail_connect, _FakeSMTP.fail_send = [], set(), set()
    monkeypatch.setattr(mailer.smtplib, "SMTP", _FakeSMTP)
    monkeypatch.setattr(settings, "smtp_host", "smtp-relay.brevo.test")
    monkeypatch.setattr(settings, "smtp_user", "brevo-login")
    monkeypatch.setattr(settings, "smtp_password", SecretStr("x"))
    monkeypatch.setattr(settings, "smtp_fallback_host", "in-v3.mailjet.test")
    monkeypatch.setattr(settings, "smtp_fallback_user", "mj-key")
    monkeypatch.setattr(settings, "smtp_fallback_password", SecretStr("y"))
    return _FakeSMTP


def test_sender_is_fixed_and_reply_to_set(smtp):
    mailer.send_mail("user@example.com", "Hi", "plain", "<p>html</p>", [("c1", b"\x89PNG")])
    msg, envelope_from = smtp.instances[0].sent[0]
    assert msg["From"] == "Delta Research <info@amitkumartech.in>"
    assert msg["Reply-To"] == "Delta Research <info@amitkumartech.in>"
    assert msg["To"] == "user@example.com"
    assert envelope_from == "info@amitkumartech.in"
    assert smtp.instances[0].login_as == "brevo-login"


def test_fallback_only_when_primary_never_got_the_message(smtp):
    smtp.fail_connect = {"smtp-relay.brevo.test"}
    mailer.send_mail("user@example.com", "Hi", "plain")
    assert [i.host for i in smtp.instances] == ["in-v3.mailjet.test"]


def test_no_fallback_after_ambiguous_send_failure(smtp):
    smtp.fail_send = {"smtp-relay.brevo.test"}
    with pytest.raises(smtplib.SMTPServerDisconnected):
        mailer.send_mail("user@example.com", "Hi", "plain")
    assert [i.host for i in smtp.instances] == ["smtp-relay.brevo.test"]


def test_unconfigured_service_refuses(monkeypatch):
    monkeypatch.setattr(settings, "smtp_host", "")
    monkeypatch.setattr(settings, "smtp_fallback_host", "")
    with pytest.raises(RuntimeError):
        mailer.send_mail("user@example.com", "Hi", "plain")


def test_alert_recipient_is_account_email_ignoring_legacy_smtp(smtp):
    legacy = SimpleNamespace(email="a@example.com", email_alerts_enabled=True, smtp_to="other@evil.test", smtp_from="x@y")
    assert email_notifications.alert_recipient(legacy) == "a@example.com"
    assert email_notifications.alert_recipient(SimpleNamespace(email="a@example.com", email_alerts_enabled=False)) is None
    assert email_notifications.alert_recipient(SimpleNamespace(email=None, email_alerts_enabled=True)) is None
    assert email_notifications.alert_recipient(None) is None


def test_alerts_off_when_service_unconfigured(monkeypatch):
    monkeypatch.setattr(settings, "smtp_host", "")
    assert email_notifications.alert_recipient(SimpleNamespace(email="a@example.com", email_alerts_enabled=True)) is None


def test_otp_goes_through_central_sender(smtp):
    from app.services import auth_service

    assert asyncio.run(auth_service.send_email_otp("new@example.com", "123456", "signup_verify")) == {"delivery": "email"}
    msg, _ = smtp.instances[0].sent[0]
    assert msg["From"] == mailer.SENDER and msg["To"] == "new@example.com"


def test_retired_smtp_routes_return_gone():
    from app.routes import profile_route

    with pytest.raises(HTTPException) as err:
        asyncio.run(profile_route.retired_smtp_routes(""))
    assert err.value.status_code == 410


def test_manual_mail_is_rate_limited(smtp):
    from app.routes import profile_route

    profile_route._LAST_MANUAL_MAIL.clear()
    acct = SimpleNamespace(id=77, email="a@example.com", delta_key_encrypted=None)
    asyncio.run(profile_route.send_test_email(acct))
    with pytest.raises(HTTPException) as err:
        profile_route._mail_account(acct)
    assert err.value.status_code == 429


def test_failed_manual_mail_does_not_lock_out_retry(smtp):
    from app.routes import profile_route

    profile_route._LAST_MANUAL_MAIL.clear()
    smtp.fail_send = {"smtp-relay.brevo.test"}
    acct = SimpleNamespace(id=78, email="a@example.com", delta_key_encrypted=None)
    with pytest.raises(HTTPException) as err:
        asyncio.run(profile_route.send_test_email(acct))
    assert err.value.status_code == 502
    smtp.fail_send = set()
    # Retry succeeds immediately without hitting 429
    res = asyncio.run(profile_route.send_test_email(acct))
    assert res["status"] == "sent"


def test_sender_refused_falls_back_to_secondary(smtp, monkeypatch):
    class _RefuseSenderSMTP(_FakeSMTP):
        def send_message(self, msg, from_addr=None):
            if self.host == "smtp-relay.brevo.test":
                raise smtplib.SMTPSenderRefused(550, b"Sender rejected", from_addr)
            return super().send_message(msg, from_addr=from_addr)

    monkeypatch.setattr(mailer.smtplib, "SMTP", _RefuseSenderSMTP)
    mailer.send_mail("user@example.com", "Hi", "plain")
    assert [i.host for i in _FakeSMTP.instances] == ["smtp-relay.brevo.test", "in-v3.mailjet.test"]


def test_fire_and_forget_catches_pre_smtp_errors(smtp, monkeypatch):
    monkeypatch.setattr(email_notifications, "build_action_email_bundle", lambda **_kw: (_ for _ in ()).throw(ValueError("bad chart")))
    acct = SimpleNamespace(id=79, email="a@example.com", email_alerts_enabled=True, delta_key_encrypted=None)
    assert asyncio.run(
        email_notifications.send_action_email(
            acct,
            event_type="TEST NOTIFICATION",
            title="Test",
            subtitle="Sub",
            spot_usd=50000.0,
        )
    ) is False
