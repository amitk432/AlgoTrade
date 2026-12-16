"""Live algos try to put the Delta account in the strategy's margin mode before entering; a failure never blocks entry (fake client, no exchange)."""

import asyncio

from fastapi import HTTPException

from app.services import algo_engine
from app.services.algo_engine import ensure_margin_mode
from app.services.trading_permissions import (
    CLOSE_ONLY,
    LIVE,
    READ_ONLY,
    TradingBlocked,
    allowed,
)


class FakeClient:
    def __init__(self, echo=None, error=None, positions=()):
        self.echo, self.error, self.positions, self.calls = echo, error, list(positions), []

    async def set_margin_mode(self, mode):
        self.calls.append(mode)
        if self.error:
            raise self.error
        return self.echo if self.echo is not None else mode

    async def margined_positions(self):
        return self.positions


def run(client, owner="u1", mode="portfolio"):
    algo_engine._MARGIN_OK.clear()
    return asyncio.run(ensure_margin_mode(client, owner, mode))


def test_switch_confirmed_by_echo():
    c = FakeClient()
    assert run(c, mode="cross") is None
    assert c.calls == ["cross"]


def test_echo_mismatch_blocks():
    assert "isolated" in run(FakeClient(echo="isolated"), mode="portfolio")


def test_rejected_switch_blocks_unless_open_positions_already_in_mode():
    err = HTTPException(422, "open positions exist")
    assert "refused" in run(FakeClient(error=err))
    assert "refused" in run(FakeClient(error=err, positions=[{"size": 5, "margin_mode": "isolated"}]))
    assert run(FakeClient(error=err, positions=[{"size": 5, "margin_mode": "portfolio"}])) is None


def test_live_trading_off_blocks():
    assert "live trading is off" in run(FakeClient(error=TradingBlocked(CLOSE_ONLY, "set_margin_mode")))


def test_confirmation_cached_per_owner_and_mode():
    algo_engine._MARGIN_OK.clear()
    c = FakeClient()
    for _ in range(2):
        assert asyncio.run(ensure_margin_mode(c, "u1", "portfolio")) is None
    assert c.calls == ["portfolio"]
    assert asyncio.run(ensure_margin_mode(c, "u1", "cross")) is None
    assert asyncio.run(ensure_margin_mode(c, "u1", "portfolio")) is None  # cross replaced it, so switch back
    assert c.calls == ["portfolio", "cross", "portfolio"]


def test_permission_table():
    assert allowed(LIVE, "set_margin_mode")
    assert not allowed(CLOSE_ONLY, "set_margin_mode")
    assert not allowed(READ_ONLY, "set_margin_mode")


def _route(monkeypatch, client, creds=("k", "s")):
    from types import SimpleNamespace

    from app.routes import profile_route

    monkeypatch.setattr(profile_route, "resolve_user_delta_credentials", lambda account: creds)
    monkeypatch.setattr(profile_route, "DeltaClient", lambda *a, **k: client)
    added = []
    db = SimpleNamespace(add=added.append, flush=lambda: asyncio.sleep(0))
    account = SimpleNamespace(id=7, email="u@example.test")
    monkeypatch.setattr(profile_route, "owner_key_for", lambda account: "user:7")
    payload = profile_route.MarginModeRequest(margin_mode="cross")
    return asyncio.run(profile_route.set_account_margin_mode(payload, account, db)), added


def test_profile_route_switches_and_audits(monkeypatch):
    algo_engine._MARGIN_OK.clear()
    c = FakeClient()
    res, added = _route(monkeypatch, c)
    assert res == {"margin_mode": "cross"} and c.calls == ["cross"]
    assert added[0].kind == "margin_mode_changed" and added[0].detail == "cross"
    assert ("user:7", "cross") in algo_engine._MARGIN_OK


def test_profile_route_refuses_without_live_trading_or_key(monkeypatch):
    import pytest

    with pytest.raises(HTTPException) as e:
        _route(monkeypatch, FakeClient(error=TradingBlocked(CLOSE_ONLY, "set_margin_mode")))
    assert e.value.status_code == 403
    with pytest.raises(HTTPException) as e:
        _route(monkeypatch, FakeClient(), creds=None)
    assert e.value.status_code == 400
    with pytest.raises(HTTPException) as e:
        _route(monkeypatch, FakeClient(echo="isolated"))
    assert e.value.status_code == 502


def test_gold_defaults_to_cross_and_refuses_portfolio():
    import pytest
    from pydantic import ValidationError

    from app.schemas.algo_schemas import AlgoStrategyPayload

    assert AlgoStrategyPayload(name="Gold", symbol="XAUT").margin_mode == "cross"
    assert AlgoStrategyPayload(name="BTC").margin_mode == "portfolio"
    with pytest.raises(ValidationError, match="Portfolio margin"):
        AlgoStrategyPayload(name="Gold", symbol="XAUT", margin_mode="portfolio")


def test_client_sends_own_user_id_and_skips_noop(monkeypatch):
    from app.integrations.delta_exchange import client as dc

    calls = []

    async def fake_request(method, path, **kw):
        calls.append((method, path, kw.get("json_body")))
        if path == "/v2/profile":
            return {"result": {"id": 5112346, "margin_mode": "portfolio"}}
        return {"result": {"id": "5112346", "margin_mode": kw["json_body"]["margin_mode"]}}

    async def live():
        return LIVE

    monkeypatch.setattr(dc, "_request", fake_request)
    c = dc.DeltaClient("k", "s", permission=live)
    assert asyncio.run(c.set_margin_mode("isolated")) == "isolated"
    assert calls[-1] == ("PUT", "/v2/users/margin_mode", {"margin_mode": "isolated", "subaccount_user_id": "5112346"})
    calls.clear()
    assert asyncio.run(c.set_margin_mode("portfolio")) == "portfolio"
    assert [m for m, *_ in calls] == ["GET"]  # already portfolio: no PUT
