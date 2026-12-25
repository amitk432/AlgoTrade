"""Every close the app sends is linked to its reason, because Delta only reports the source as "api"."""

import asyncio
from types import SimpleNamespace

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.models  # noqa: F401 - register every table
from app.db.base import Base
from app.services import portfolio_services as ps


class FakeDelta:
    next_id = 100

    async def open_orders(self):
        return []

    async def place_order(self, body):
        FakeDelta.next_id += 1
        return {"id": FakeDelta.next_id}


def leg(kind, pid, upnl):
    return {
        "symbol": f"{kind}-BTC-50200-251226", "product_id": pid, "size": -300, "side": "short", "entry_price": 81.0,
        "contract_value": 0.001, "unrealized_pnl_usd": upnl, "realizable_pnl_usd": upnl,
    }


def test_default_take_profit_reason_reaches_history(monkeypatch):
    monkeypatch.setattr(ps, "fire_action_email", lambda *a, **k: None)

    async def go():
        engine = create_async_engine("sqlite+aiosqlite://")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        account = SimpleNamespace(id=None, trading_mode="live", owner_key="user:3", default_sl_tp_enabled=True)
        monkeypatch.setattr(ps, "owner_key_for", lambda a: a.owner_key)
        async with sessions.begin() as db:
            res = await ps.check_default_50_sl_tp(db, account, [leg("C", 1, 6.6), leg("P", 2, 17.7)], FakeDelta())
        async with sessions.begin() as db:
            own = await ps.exit_reasons(db, account)
            other = await ps.exit_reasons(db, SimpleNamespace(owner_key="user:4"))
        await engine.dispose()
        return res, own, other

    res, own, other = asyncio.run(go())
    assert res["triggered"] == "DEFAULT 50% TP HIT"
    assert set(own) == {"101", "102"}
    assert all("hit default 50% TP" in reason for reason in own.values())
    assert other == {}


def test_a_failed_close_records_nothing():
    added = []
    db = SimpleNamespace(add=added.append)
    ps.record_exit_reason(db, None, [], "any")
    ps.record_exit_reason(db, None, [{"order": {}}], "any")
    ps.record_exit_reason(None, None, [{"order": {"id": 1}}], "any")
    assert added == []
