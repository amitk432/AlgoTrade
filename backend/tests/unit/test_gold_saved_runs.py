"""Gold options straddle runs are saved like BTC manual runs (symbol XAUT) and never lost on a DB error."""

import asyncio
import json
from contextlib import asynccontextmanager
from datetime import date
from types import SimpleNamespace

from sqlalchemy.exc import OperationalError

from app.services import gold_options_runs


class _FakeDb:
    def __init__(self, fail=False):
        self.added, self.fail = [], fail

    @asynccontextmanager
    async def begin_nested(self):
        yield

    async def scalar(self, *_a, **_k):
        return None  # code is free

    def add(self, row):
        if self.fail:
            raise OperationalError("insert", {}, Exception("db down"))
        self.added.append(row)

    async def flush(self):
        return None


BODY = gold_options_runs.GoldOptionsStraddleRequest(start_date=date(2026, 7, 23), end_date=date(2026, 12, 9),
                                             entry_time_ist="22:00", exit_time_ist="05:00", lots_per_leg=100, initial_capital_usd=100)
RESULT = {"capital_return_pct": "11.35", "max_drawdown_usd": "-4.29", "net_pnl_usd": "11.35", "trades": [{}, {}, {}]}


def test_run_saved_as_xaut_manual_backtest():
    db = _FakeDb()
    code = asyncio.run(gold_options_runs._save_options_run(db, SimpleNamespace(id=7), BODY, RESULT))
    assert code.startswith("XAU-23Jul26-09Dec26-2200-L100-")
    (row,) = db.added
    assert (row.symbol, row.mode, row.user_id, row.trades_count) == ("XAUT", "manual", 7, 3)
    assert row.drawdown_pct == 4.29 and row.return_pct == 11.35  # drawdown stored positive, % of $100 capital
    assert json.loads(row.result_json)["backtest_id"] == code
    assert json.loads(row.params_json)["exit_time_ist"] == "05:00"


def test_db_failure_returns_none_instead_of_losing_result():
    assert asyncio.run(gold_options_runs._save_options_run(_FakeDb(fail=True), None, BODY, RESULT)) is None


def test_run_by_payload_resolves_creator_and_fallbacks():
    from app.repositories import backtest_repository

    creators = {7: {"name": "Amit Kumar", "avatar_url": "https://example.com/a.png"}}
    assert backtest_repository.run_by_payload(7, creators) == {
        "name": "Amit Kumar",
        "avatar_url": "https://example.com/a.png",
    }
    assert backtest_repository.run_by_payload(None, creators) == {
        "name": "Workspace Operator",
        "avatar_url": None,
    }
    assert backtest_repository.run_by_payload(99, creators) == {
        "name": "User #99",
        "avatar_url": None,
    }
