"""How Delta HTTP responses map to errors, and the protection loop's per-user quota floor."""

import asyncio

import httpx
import pytest
from fastapi import HTTPException

from app.integrations.delta_exchange import client as dc
from app.workers.protection_loop import (
    POSITIONS_COST,
    USER_QUOTA_SHARE,
    loop_interval_seconds,
)


def _call(monkeypatch, handler):
    monkeypatch.setattr(dc, "_shared_client", httpx.AsyncClient(base_url="https://x", transport=httpx.MockTransport(handler)))
    return asyncio.run(dc._request("GET", "/v2/positions/margined"))


def test_429_raises_rate_limited_with_reset(monkeypatch):
    with pytest.raises(dc.RateLimited) as e:
        _call(monkeypatch, lambda r: httpx.Response(429, headers={"X-RATE-LIMIT-RESET": "4200"}))
    assert e.value.status_code == 429 and e.value.reset_seconds == 4.2


def test_429_reset_has_half_second_floor(monkeypatch):
    with pytest.raises(dc.RateLimited) as e:
        _call(monkeypatch, lambda r: httpx.Response(429, headers={"X-RATE-LIMIT-RESET": "10"}))
    assert e.value.reset_seconds == 0.5


@pytest.mark.parametrize(
    ("resp", "status"),
    [
        (httpx.Response(401, json={"error": {"code": "invalid_api_key"}}), 422),
        (httpx.Response(400, json={"error": {"code": "bad_schema"}}), 422),
        (httpx.Response(200, json={"success": False, "error": {"code": "x"}}), 422),
        (httpx.Response(200, content=b"<html>"), 502),
        (httpx.Response(503, content=b"<html>"), 502),  # 422 would pause balance protection for 5 minutes
    ],
)
def test_error_responses_map_to_http_exceptions(monkeypatch, resp, status):
    with pytest.raises(HTTPException) as e:
        _call(monkeypatch, lambda r: resp)
    assert e.value.status_code == status


def test_network_error_is_502(monkeypatch):
    def boom(_r):
        raise httpx.ConnectError("down")

    with pytest.raises(HTTPException) as e:
        _call(monkeypatch, boom)
    assert e.value.status_code == 502


def test_success_returns_payload(monkeypatch):
    assert _call(monkeypatch, lambda r: httpx.Response(200, json={"result": [1]})) == {"result": [1]}


def test_protection_interval_respects_user_quota_share():
    floor = POSITIONS_COST / (dc.DELTA_QUOTA_UNITS_PER_SEC * USER_QUOTA_SHARE)
    assert loop_interval_seconds(200) == 0.2
    assert loop_interval_seconds(50) == pytest.approx(floor)  # never faster than 30% of the user's quota
    assert 0.2 * 1 > floor  # the 200ms default stays inside the share
