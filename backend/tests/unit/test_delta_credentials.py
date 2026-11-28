import httpx
from pydantic import SecretStr

from app.core.config import settings
from app.integrations.delta_exchange.authentication import (
    INDIA_API,
    IndiaApiAuth,
    signature,
)
from app.services.delta_credentials import (
    credential_status,
    load_credentials,
    remove_credentials,
    save_credentials,
)


def test_credentials_are_encrypted_and_removable(tmp_path, monkeypatch):
    path = tmp_path / "delta" / "credentials"
    monkeypatch.setattr(settings, "delta_credentials_path", path)
    monkeypatch.setattr(settings, "api_token", SecretStr("operator-token"))
    assert not credential_status()["configured"]
    save_credentials("sentinel-key", "sentinel-secret")
    assert b"sentinel" not in path.read_bytes()
    assert path.stat().st_mode & 0o777 == 0o600
    assert load_credentials() == ("sentinel-key", "sentinel-secret")
    monkeypatch.setattr(settings, "api_token", SecretStr("rotated-token"))
    assert credential_status()["needs_reentry"]
    remove_credentials()
    assert load_credentials() is None


def test_auth_signs_the_encoded_archive_query():
    def respond(request):
        assert request.headers["api-key"] == "test-key"
        assert request.headers["signature"] == signature(
            "test-secret",
            "GET",
            request.headers["timestamp"],
            "/v2/trades_history/files/daily",
            "?symbol=BTC&month=11",
        )
        return httpx.Response(200)

    with httpx.Client(
        base_url=INDIA_API,
        auth=IndiaApiAuth("test-key", "test-secret"),
        transport=httpx.MockTransport(respond),
    ) as client:
        assert (
            client.get(
                "/v2/trades_history/files/daily",
                params={"symbol": "BTC", "month": "11"},
            ).status_code
            == 200
        )
