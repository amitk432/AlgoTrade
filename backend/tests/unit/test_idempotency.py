"""A repeated submission must never place a second order."""

import asyncio

import pytest
from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.db.base import Base
from app.services import idempotency

pytest.importorskip("aiosqlite")


class Order(BaseModel):
    size: int = 1


@pytest.fixture
async def store(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'keys.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.tables["idempotency_keys"].create)
    monkeypatch.setattr(idempotency, "sessions", async_sessionmaker(engine, expire_on_commit=False))
    yield
    await engine.dispose()


def exchange(*outcomes):
    calls = []

    async def call():
        calls.append(1)
        await asyncio.sleep(0.01)
        out = outcomes[min(len(calls), len(outcomes)) - 1]
        if isinstance(out, Exception):
            raise out
        return out

    return call, calls


async def once(call, *, key="key-00000001", size=1, account=None, **kw):
    return await idempotency.run_once(account, key, "place_order", Order(size=size), call, **kw)


async def test_repeat_replays_and_changed_payload_conflicts(store):
    call, calls = exchange({"order": {"id": 7}})
    assert await once(call) == await once(call) == {"order": {"id": 7}}
    with pytest.raises(HTTPException) as err:
        await once(call, size=2)
    assert err.value.status_code == 409 and len(calls) == 1


async def test_simultaneous_duplicates_reach_the_exchange_once(store):
    call, calls = exchange({"order": {"id": 7}})
    results = await asyncio.gather(*(once(call) for _ in range(5)), return_exceptions=True)
    assert len(calls) == 1
    assert all(r == {"order": {"id": 7}} or r.status_code == 409 for r in results)


async def test_unknown_outcome_is_not_resent_but_a_refusal_can_be_retried(store):
    call, calls = exchange(HTTPException(502, "timeout"))
    for expected in (502, 409):
        with pytest.raises(HTTPException) as err:
            await once(call)
        assert err.value.status_code == expected
    assert len(calls) == 1
    call, calls = exchange(HTTPException(422, "insufficient margin"), {"ok": True})
    with pytest.raises(HTTPException):
        await once(call, key="key-00000002")
    assert await once(call, key="key-00000002") == {"ok": True}


async def test_keys_belong_to_one_account(store):
    from types import SimpleNamespace

    call, _ = exchange({"n": 1}, {"n": 2})
    assert await once(call, account=SimpleNamespace(id=1)) != await once(call, account=SimpleNamespace(id=2))


async def test_store_outage_blocks_an_opening_order_but_never_a_close(monkeypatch):
    class Down:
        def begin(self):
            raise OperationalError("insert", {}, Exception("db down"))

    monkeypatch.setattr(idempotency, "sessions", Down())
    call, calls = exchange({"ok": True})
    with pytest.raises(OperationalError):
        await once(call)
    assert not calls
    assert await once(call, protective=True) == {"ok": True}


async def test_order_route_places_one_order_for_a_repeated_request(store, monkeypatch):
    import httpx

    from app.core.security import account
    from app.main import app
    from app.routes import portfolio_route

    sent = []

    class Delta:
        async def place_order(self, body):
            sent.append(body)
            return {"id": len(sent), "product_symbol": "C-BTC-1"}

    async def spot():
        return 1.0

    monkeypatch.setattr(portfolio_route.portfolio_services, "require_delta_client", lambda _account: Delta())
    monkeypatch.setattr(portfolio_route, "public_btc_spot", spot)
    monkeypatch.setitem(app.dependency_overrides, account, lambda: None)
    order = {"product_id": 1, "side": "sell", "size": 5, "order_type": "market_order"}
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as client:
        async def post(size=5, **headers):
            return await client.post("/api/portfolio/orders", json={**order, "size": size}, headers=headers)

        first = await post(**{"Idempotency-Key": "ticket-0001"})
        again = await post(**{"Idempotency-Key": "ticket-0001"})
        assert (first.status_code, again.status_code) == (201, 201) and first.json() == again.json() and len(sent) == 1
        assert (await post(6, **{"Idempotency-Key": "ticket-0001"})).status_code == 409
        assert (await post(**{"Idempotency-Key": "short"})).status_code == 422
        await post()
        assert len(sent) == 2  # clients that send no key behave as before
