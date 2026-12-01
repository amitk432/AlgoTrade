import pytest


@pytest.mark.smoke
def test_api_health_smoke(operator_client):
    resp = operator_client.health()
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


@pytest.mark.smoke
def test_api_session_smoke(operator_client):
    resp = operator_client.session()
    assert resp.status_code == 200
    data = resp.json()
    assert "user" in data


@pytest.mark.smoke
def test_api_unauthenticated_rejected(raw_client):
    resp = raw_client.get("/api/algos")
    assert resp.status_code in (401, 403)
