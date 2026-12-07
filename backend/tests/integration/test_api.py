from fastapi.testclient import TestClient

from app.main import app


def test_session_requires_operator():
    with TestClient(app) as client:
        assert client.get("/api/auth/session").status_code in (401, 403)
        assert (
            client.get(
                "/api/auth/session", headers={"Authorization": "Bearer test-token"}
            ).json()["execution"]
            == "close_only"  # real operator trading permission; live is never the default
        )
