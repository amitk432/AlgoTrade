from uuid import UUID

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db.base import Base
from app.models.algo_models import AlgoStrategy
from app.services.algo_engine import serialize_algo


def test_each_strategy_gets_a_hidden_uuid():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine, tables=[AlgoStrategy.__table__])
    with Session(engine) as db:
        a, b = AlgoStrategy(owner_key="u1", name="A"), AlgoStrategy(owner_key="u1", name="B")
        db.add_all([a, b])
        db.flush()
        assert UUID(a.strategy_uid).version == 4
        assert a.strategy_uid != b.strategy_uid
        payload = serialize_algo(a)
        assert "strategy_uid" not in payload
        assert a.strategy_uid not in repr(payload)
