"""Trade pages: no gaps, no duplicates, nobody else's trades. Hostile input stays data."""

from types import SimpleNamespace

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.db.base import Base
from app.models.algo_models import AlgoStrategy, AlgoTradeCycle
from app.models.user_models import User
from app.repositories import user_repository
from app.routes import algo_route
from app.services.algo_engine import serialize_cycle

pytest.importorskip("aiosqlite")


async def test_pages_cover_every_owned_trade_once(tmp_path):
    algo_route._CLOSED_RULES.clear()
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'c.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(lambda c: Base.metadata.create_all(c, tables=[AlgoStrategy.__table__, AlgoTradeCycle.__table__]))
    me = SimpleNamespace(id=5)
    async with AsyncSession(engine, expire_on_commit=False) as db:
        db.add_all([AlgoStrategy(id=1, owner_key="user:5", name="mine"), AlgoStrategy(id=2, owner_key="user:6", name="theirs")])
        await db.flush()
        rows = [
            AlgoTradeCycle(algo_id=1 if i % 4 else 2, algo_name="a", owner_key="user:5" if i % 4 else "user:6", orders_json="[]",
                           status="closed" if i > 2 else "open", exit_thresholds={"stop_loss_usd": -i, "samples": [i] * 50})
            for i in range(1, 24)
        ]
        db.add_all(rows)
        await db.commit()
        mine = [serialize_cycle(r) for r in reversed(rows) if r.owner_key == "user:5"]
        db.expunge_all()
        for _ in range(2):  # the second pass is served from the rules cache
            seen, before = [], None
            while True:
                page = await algo_route.list_cycles(me, db, before=before, limit=5)
                seen += page["cycles"]
                if (before := page["next_before"]) is None:
                    break
            assert [c["exit_thresholds"] for c in seen] == [c["exit_thresholds"] for c in mine]
            assert [c["id"] for c in seen] == [c["id"] for c in mine]
    await engine.dispose()


async def test_injection_text_is_only_ever_a_value(tmp_path):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'u.db'}")
    async with engine.begin() as conn:
        await conn.run_sync(User.__table__.create)
    async with AsyncSession(engine) as db:
        db.add(User(name="A", email="a@example.com"))
        await db.flush()
        for text in ("' OR 1=1 --", "a@example.com' --", "x'; DROP TABLE users; --"):
            assert await user_repository.by_email(db, text) is None
        assert (await user_repository.by_email(db, "a@example.com")).name == "A"
    await engine.dispose()
