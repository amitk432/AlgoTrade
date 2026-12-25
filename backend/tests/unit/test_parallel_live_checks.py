"""Live stop checks: requests run together, prices are the newest available, and fills are not served stale."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.integrations.delta_exchange import client as delta_client
from app.integrations.delta_exchange.client import DeltaClient
from app.services import algo_engine, portfolio_services

CALL, PUT = "C-BTC-90000-010127", "P-BTC-90000-010127"


def _cycle():
    return SimpleNamespace(id=1, mode="live", call_symbol=CALL, put_symbol=PUT, lots_per_leg=10, call_lots=10, put_lots=10,
                           entry_time_utc=datetime.now(UTC), orders_json="[]", close_reason=None)


def _evaluate(monkeypatch, *, streamed, chain, positions):
    """Run one check up to the point where positions are valued; return the quotes that valuation received."""
    seen = {}

    class Valued(Exception):
        pass

    def enrich(_raw, tickers):
        seen.update(tickers)
        raise Valued

    client = SimpleNamespace(monitored_positions=positions)
    monkeypatch.setattr(algo_engine, "streamed_leg_tickers", streamed)
    monkeypatch.setattr(algo_engine, "public_btc_option_tickers", chain)
    monkeypatch.setattr(algo_engine, "_enrich_positions", enrich)
    monkeypatch.setattr(algo_engine, "DeltaClient", lambda *_a, **_k: client)
    monkeypatch.setattr(algo_engine, "resolve_user_delta_credentials", lambda _a: ("k", "s"))
    monkeypatch.setattr(algo_engine, "permission_for", lambda _a: None)
    algo = SimpleNamespace(id=1, execution_mode="live", symbol="BTC", entry_time_ist="10:00", exit_time_ist="09:00",
                           active_days_json="[]", last_entered_date_ist=None, last_run_at=None)
    db = SimpleNamespace(scalar=AsyncMock(return_value=_cycle()), flush=AsyncMock())
    with pytest.raises(Valued):
        asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, None))
    return seen


def test_stop_check_uses_the_price_that_arrived_during_the_positions_call(monkeypatch):
    price = {"mark": "100"}

    async def positions():
        price["mark"] = "175"  # the market moves while Delta answers
        return [{"symbol": CALL, "size": -10}]

    seen = _evaluate(monkeypatch, positions=positions, chain=AsyncMock(side_effect=AssertionError("stream is fresh")),
                     streamed=lambda *_a: [{"symbol": CALL, "mark_price": price["mark"], "spot_price": "90000"}])
    assert seen[CALL]["mark_price"] == "175"


def test_positions_and_the_option_chain_are_requested_together(monkeypatch):
    async def run_together(barrier=[]):  # noqa: B006 - shared on purpose: both calls must be in flight at once
        barrier.append(1)
        for _ in range(100):
            if len(barrier) == 2:
                return
            await asyncio.sleep(0.001)
        raise AssertionError("requests ran one after the other")

    async def positions():
        await run_together()
        return []

    async def chain():
        await run_together()
        return [{"symbol": CALL, "spot_price": "90000"}]

    assert CALL in _evaluate(monkeypatch, streamed=lambda *_a: None, chain=chain, positions=positions)


def test_one_failed_order_lookup_does_not_stop_the_other_leg_being_resent():
    sent_at = (datetime.now(UTC) - timedelta(seconds=30)).isoformat()
    cycle = _cycle()
    cycle.orders_json = json.dumps([{"action": "EXIT", "symbol": s, "order_id": s, "time_utc": sent_at} for s in (CALL, PUT)])

    async def order_by_id(order_id):
        if order_id == PUT:
            raise algo_engine.HTTPException(502, "down")
        return {"state": "cancelled", "size": 10, "unfilled_size": 4}

    legs = [{"symbol": s, "size": -10} for s in (CALL, PUT)]
    due, waiting = asyncio.run(algo_engine._exit_progress(SimpleNamespace(order_by_id=order_by_id), cycle, legs, datetime.now(UTC)))
    assert [(d["symbol"], d["size"]) for d in due] == [(CALL, -4)] and waiting


def test_protection_reads_streamed_legs_and_falls_back_to_the_chain_per_asset(monkeypatch):
    gold = "C-XAUT-4000-010127"
    download = AsyncMock(side_effect=lambda asset: [{"symbol": gold, "asset": asset}])
    monkeypatch.setattr(portfolio_services, "streamed_leg_tickers", lambda asset, legs: [{"symbol": s} for s in legs] if asset == "BTC" else None)
    monkeypatch.setattr(portfolio_services, "public_option_tickers", download)
    rows = asyncio.run(portfolio_services._option_tickers_for_positions(
        [{"product_symbol": CALL, "size": -1}, {"product_symbol": gold, "size": -1}, {"product_symbol": PUT, "size": 0}]))
    assert [r["symbol"] for r in rows] == [CALL, gold]
    download.assert_awaited_once_with("XAUT")


def test_reconciliation_can_ask_for_newer_fills_than_the_history_cache(monkeypatch):
    request = AsyncMock(return_value={"result": [{"id": 1}], "meta": {}})
    monkeypatch.setattr(delta_client, "_request", request)
    monkeypatch.setattr(delta_client, "_HISTORY_CACHE", {})

    async def run():
        client = DeltaClient("k", "s")
        await client.all_recent_fills()
        await client.all_recent_fills()
        assert request.await_count == 1
        await client.all_recent_fills(max_age=0)
        assert request.await_count == 2

    asyncio.run(run())
