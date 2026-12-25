import json
import logging

from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import create_async_engine

from app.core import observability
from app.core.logging import StructuredFormatter, redact
from app.main import app


def _line(record_args, exc_info=None):
    return json.loads(StructuredFormatter().format(logging.LogRecord("t", logging.INFO, "f", 1, *record_args, exc_info)))


def test_logs_keep_tracebacks_and_hide_secrets():
    try:
        raise ValueError("postgresql://app:hunter2@db/x")
    except ValueError as exc:
        entry = _line(("key %s", ("Bearer usr_abcdefghijklmnop",)), (type(exc), exc, exc.__traceback__))
    assert "ValueError" in entry["exception"] and "hunter2" not in entry["exception"]
    assert "abcdefghijklmnop" not in entry["message"]
    assert "s3cret" not in redact("api_key=s3cret99 'password': 's3cret99'")
    assert redact("Algo 12 closed at 578.40 points") == "Algo 12 closed at 578.40 points"


def test_request_id_is_returned_and_metrics_use_route_templates():
    observability.http_latency.clear()
    client = TestClient(app)
    assert client.get("/api/health", headers={"X-Request-ID": "abc-12345678"}).headers["x-request-id"] == "abc-12345678"
    assert client.get("/api/health", headers={"X-Request-ID": "bad id\\n"}).headers["x-request-id"] != "bad id\\n"
    client.get("/api/algos/cycles/987654/timeline")
    client.get("/api/nope-123")
    text = client.get("/metrics").text
    assert 'route="/api/algos/cycles/{cycle_id}/timeline"' in text and "987654" not in text and "nope-123" not in text
    assert client.get("/api/metrics").status_code in (401, 403)
    body = client.get("/api/metrics", headers={"Authorization": "Bearer test-token"}).json()
    assert any(r["route"] == "/api/health" and r["count"] == 2 for r in body["routes"])


def test_quantiles_interpolate_within_a_bucket():
    hist = observability.Histogram()
    for _ in range(95):
        hist.observe(0.02)
    for _ in range(5):
        hist.observe(0.4)
    assert 10 < hist.quantile_ms(0.5) < 25 and 250 < hist.quantile_ms(0.99) <= 500


def test_unhandled_error_returns_json_with_the_request_id(monkeypatch):
    async def boom():
        raise RuntimeError("password=hunter2")

    monkeypatch.setitem(app.dependency_overrides, observability.authorize, boom)
    response = TestClient(app).get("/api/metrics", headers={"Authorization": "Bearer x"})
    assert response.status_code == 500 and response.json()["request_id"] == response.headers["x-request-id"]
    assert "hunter2" not in response.text


def test_ready_reports_a_missing_database(monkeypatch):
    # Port 1 refuses connections, so this holds even where a real database is running (CI).
    monkeypatch.setattr(observability, "engine", create_async_engine("postgresql+asyncpg://nobody@127.0.0.1:1/none"))
    assert TestClient(app).get("/api/ready").status_code == 503
