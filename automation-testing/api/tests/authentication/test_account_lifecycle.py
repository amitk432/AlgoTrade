from uuid import uuid4

import pytest
from app.services import auth_service

pytestmark = [pytest.mark.smoke, pytest.mark.regression, pytest.mark.integration]


@pytest.fixture
def account(raw_client, monkeypatch):
    outbox = []

    async def capture(recipient, code, purpose):
        outbox.append((recipient, code, purpose))
        return {"delivery": "captured"}

    monkeypatch.setattr(auth_service, "send_email_otp", capture)
    payload = {
        "name": "Delta QA",
        "email": f"qa-{uuid4().hex}@example.invalid",
        "password": "Synthetic-password-9",
    }
    created = raw_client.post("/api/auth/signup", json=payload)
    assert created.status_code == 201
    assert "dev_otp" not in created.json()
    assert [(recipient, purpose) for recipient, _, purpose in outbox] == [(payload["email"], "signup_verify")]
    return payload, outbox


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.case("TC-AUTH-API-001", "FR-1.1", "P0")
def test_verification_login_reset_and_revocation(raw_client, account):
    payload, outbox = account
    email = payload["email"]
    code = outbox[-1][1]
    verification = raw_client.post("/api/auth/verify-email", json={"email": email, "otp": code})
    assert verification.status_code == 200
    token = verification.json()["access_token"]
    replay = raw_client.post("/api/auth/verify-email", json={"email": email, "otp": code})
    assert replay.status_code == 400
    duplicate = raw_client.post("/api/auth/signup", json=payload)
    assert duplicate.status_code == 409
    credentials = {"email": email, "password": payload["password"]}
    login = raw_client.post("/api/auth/login", json=credentials)
    assert login.status_code == 200
    second_token = login.json()["access_token"]
    assert second_token != token
    session = raw_client.get("/api/auth/session", headers=bearer(token))
    assert session.status_code == 200
    assert session.json()["role"] == "user"
    assert session.json()["user"]["email"] == email
    assert raw_client.post("/api/auth/forgot-password", json={"email": email}).status_code == 200
    recipient, reset_code, purpose = outbox[-1]
    assert (recipient, purpose) == (email, "password_reset")
    reset = raw_client.post("/api/auth/reset-password", json={
        "email": email, "otp": reset_code, "new_password": "New-synthetic-password-9",
    })
    assert reset.status_code == 200
    for superseded in (token, second_token):
        assert raw_client.get("/api/auth/session", headers=bearer(superseded)).status_code == 401
    assert raw_client.post("/api/auth/login", json=credentials).status_code == 401
    replacement = bearer(reset.json()["access_token"])
    assert raw_client.post("/api/auth/logout", headers=replacement).status_code == 200
    assert raw_client.get("/api/auth/session", headers=replacement).status_code == 401


@pytest.mark.negative
@pytest.mark.case("TC-AUTH-API-002", "FR-1.1", "P1")
def test_wrong_code_cannot_verify_account(raw_client, account):
    payload, outbox = account
    code = outbox[-1][1]
    wrong = f"{(int(code) + 1) % 1000000:06}"
    result = raw_client.post("/api/auth/verify-email", json={"email": payload["email"], "otp": wrong})
    assert result.status_code == 400
    assert result.json()["detail"] == "Invalid verification code."
    assert "access_token" not in result.json()
