"""Emergency stop end to end against in-memory SQLite and a fake exchange (no real orders)."""

import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.models  # noqa: F401 - register every table
from app.db.base import Base
from app.models.algo_models import AlgoExecutionLog, AlgoStrategy
from app.models.user_models import AuditEvent
from app.routes import algo_route


class FakeDelta:
    def __init__(self, *_, **__):
        self.sent = []

    async def open_orders(self):
        return [
            {"id": 1, "product_id": 10, "product_symbol": "C-BTC-1", "side": "sell", "size": 100},
            {"id": 2, "product_id": 10, "product_symbol": "C-BTC-1", "stop_order_type": "stop_loss_order"},
        ]

    async def cancel_order(self, order_id, product_id):
        self.sent.append(("cancel", order_id))
        return {"id": order_id}

    async def margined_positions(self):
        return [{"product_id": 10, "product_symbol": "C-BTC-1", "size": -100, "entry_price": "500"}]

    async def place_order(self, body):
        self.sent.append(("order", body["side"], body["size"], body["reduce_only"]))
        return {"id": 99}


def run(flatten, monkeypatch):
    async def go():
        engine = create_async_engine("sqlite+aiosqlite://")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        fake = FakeDelta()
        monkeypatch.setattr(algo_route, "sessions", sessions)
        monkeypatch.setattr(algo_route, "resolve_user_delta_credentials", lambda _a: ("k", "s"))
        monkeypatch.setattr(algo_route, "DeltaClient", lambda *a, **k: fake)
        monkeypatch.setattr(algo_route, "fire_action_email", lambda *a, **k: None)
        async with sessions.begin() as db:
            db.add_all([
                AlgoStrategy(owner_key="operator", name="A", is_active=True),
                AlgoStrategy(owner_key="operator", name="B", is_active=False),
                AlgoStrategy(owner_key="user:7", name="other owner", is_active=True),
            ])
        async with sessions.begin() as db:
            res = await algo_route.emergency_stop_all(None, db, algo_route.EmergencyStopRequest(flatten=flatten))
        async with sessions.begin() as db:
            active = {a.name: a.is_active for a in await db.scalars(select(AlgoStrategy))}
            logs = list(await db.scalars(select(AlgoExecutionLog)))
            audits = list(await db.scalars(select(AuditEvent)))
        await engine.dispose()
        return res, fake.sent, active, logs, audits

    return asyncio.run(go())


def test_stop_pauses_own_algos_and_cancels_only_opening_orders(monkeypatch):
    res, sent, active, logs, audits = run(False, monkeypatch)
    assert active == {"A": False, "B": False, "other owner": True}
    assert res["paused"] == ["A"] and len(logs) == 1
    assert sent == [("cancel", 1)]  # the stop-loss order stays working
    assert res["closed"] == [] and res["errors"] == []
    assert audits[0].kind == "emergency_stop"


def test_stop_with_flatten_closes_positions_reduce_only(monkeypatch):
    res, sent, *_ = run(True, monkeypatch)
    assert ("order", "buy", 100, True) in sent
    assert res["closed"] == [{"symbol": "C-BTC-1"}] and res["positions_found"] == 1
