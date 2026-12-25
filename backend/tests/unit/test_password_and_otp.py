import hashlib
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services import auth_service


def _legacy(password: str) -> str:
    salt = b"0" * 16
    return f"scrypt$16384$8$1${salt.hex()}${hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32).hex()}"


async def test_old_hash_still_signs_in_and_is_upgraded_only_on_success():
    user = SimpleNamespace(password_hash=_legacy("Right-pass-1"))
    assert not await auth_service.check_password("wrong", user)
    assert user.password_hash.startswith("scrypt$")
    assert await auth_service.check_password("Right-pass-1", user)
    assert user.password_hash.startswith("$argon2id$v=19$m=19456,t=2,p=1$")
    upgraded = user.password_hash
    assert await auth_service.check_password("Right-pass-1", user) and user.password_hash == upgraded


async def test_unknown_account_and_damaged_hash_are_refused():
    assert not await auth_service.check_password("x", None)
    assert not auth_service.verify_password("x", "$argon2id$broken")


async def test_codes_are_never_returned_or_logged_unless_the_dev_setting_is_on(monkeypatch, caplog):
    monkeypatch.setattr(auth_service.mailer, "configured", lambda: False)
    monkeypatch.setattr(auth_service.settings, "dev_email_otp", False)
    with pytest.raises(HTTPException) as err:
        await auth_service.send_email_otp("a@b.co", "482913", "password_reset")
    assert err.value.status_code == 503 and "482913" not in caplog.text + str(err.value.detail)
    monkeypatch.setattr(auth_service.settings, "dev_email_otp", True)
    assert (await auth_service.send_email_otp("a@b.co", "482913", "password_reset"))["dev_otp"] == "482913"
