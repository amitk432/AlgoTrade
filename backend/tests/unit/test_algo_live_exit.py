"""Live exit path of evaluate_algo_cycle: a stop that only partly closes must never mark the cycle closed."""

import asyncio
from datetime import UTC, datetime, timedelta
from json import loads

import pytest
from fastapi import HTTPException

from app.models.algo_models import AlgoStrategy, AlgoTradeCycle
from app.services import algo_engine
from app.services.portfolio_services import close_all_active_positions

CALL, PUT = "C-BTC-90000-311230", "P-BTC-90000-311230"


class _FakeDb:
    def __init__(self, cycle):
        self.cycle = cycle
        self.added: list[object] = []

    def add(self, obj):
        self.added.append(obj)

    async def scalar(self, *_a, **_k):
        return self.cycle

    async def flush(self):
        return None


class _FakeClient:
    def __init__(self, *_a, **_k):
        pass

    async def margined_positions(self):
        return [{"symbol": CALL, "size": -100}, {"symbol": PUT, "size": -100}]

    async def wallet_balances(self):
        return [{"balance": "940", "asset_symbol": "USD"}]


def _setup(monkeypatch, closed_legs: int):
    async def _tickers(*_a, **_k):
        return [{"symbol": CALL, "spot_price": "90000"}, {"symbol": PUT, "spot_price": "90000"}]

    def _enrich(raw, _tickers):
        # Combined -60 USD: past the 50 USD hard stop.
        return [{**p, "abs_size": 100, "unrealized_pnl_usd": -30.0, "mark_price": "500", "entry_price": "200"} for p in raw]

    async def _close_all(_client, positions, tag=None):
        return [{"symbol": p["symbol"], "order": {"id": f"X{i}", "side": "buy", "size": 100, "state": "closed"}}
                for i, p in enumerate(positions[:closed_legs])]

    monkeypatch.setattr(algo_engine, "public_btc_option_tickers", _tickers)
    monkeypatch.setattr(algo_engine, "_enrich_positions", _enrich)
    monkeypatch.setattr(algo_engine, "_estimate_positions_roundtrip_fee_usd", lambda _p: 2.0)
    monkeypatch.setattr(algo_engine, "close_all_active_positions", _close_all)
    monkeypatch.setattr(algo_engine, "resolve_user_delta_credentials", lambda _a: ("k", "s"))
    monkeypatch.setattr(algo_engine, "permission_for", lambda _a: None)
    monkeypatch.setattr(algo_engine, "DeltaClient", _FakeClient)
    monkeypatch.setattr(algo_engine, "fire_action_email", lambda *a, **k: None)

    algo = AlgoStrategy(
        id=1, owner_key="operator", name="Live SL test", strategy_type="btc_atm_straddle", is_active=True,
        execution_mode="live", symbol="BTC", expiry_mode="daily", entry_time_ist="10:00", exit_time_ist="09:00",
        exit_next_day=True, active_days_json="[0,1,2,3,4,5,6]", lots_per_leg=100,
        combined_stop_loss_usd=50.0, combined_sl_unit="usd", combined_take_profit_usd=500.0, combined_tp_unit="usd",
        trailing_sl_enabled=False, trailing_sl_activate_usd=0.0, trailing_sl_offset_usd=0.0,
        breakeven_enabled=False, total_runs=1, total_pnl_usd=0.0,
    )
    cycle = AlgoTradeCycle(
        id=7, algo_id=1, mode="live", status="open", call_symbol=CALL, put_symbol=PUT, lots_per_leg=100,
        entry_time_utc=datetime.now(UTC) - timedelta(minutes=30), starting_capital_usd=1000.0, orders_json="[]",
    )
    return algo, cycle, _FakeDb(cycle)


def test_partial_live_exit_keeps_cycle_open_and_flags_exit_failed(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=1)
    res = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
    assert res["status"] == "exit_failed"
    assert cycle.status == "open"  # still owned by the algo so the next tick retries the stop
    assert cycle.net_pnl_usd is None
    assert algo.last_status == "exit_failed" and "1/2 legs" in algo.last_message
    assert algo.total_pnl_usd == 0.0


def test_full_live_exit_closes_cycle_with_net_pnl_after_fees(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)
    asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
    assert cycle.status == "closed"
    assert cycle.gross_pnl_usd == -60.0
    assert cycle.net_pnl_usd == -62.0  # gross minus the 2 USD round-trip fee
    assert cycle.ending_capital_usd == 940.0  # live: real wallet balance, not a computed one
    assert algo.last_status == "close_sl"
    assert algo.total_pnl_usd == -62.0
    exits = [o for o in loads(cycle.orders_json) if o["action"] == "EXIT"]
    assert {o["symbol"] for o in exits} == {CALL, PUT}


@pytest.mark.parametrize(
    ("put_result", "lookup_result", "close_result", "expected_closes", "expected_status", "expected_unwind"),
    [
        ({"size": 100, "unfilled_size": 100}, None, None, 0, "entry_failed", "0/0"),
        ({"success": True}, None, None, 0, "entry_failed", "0/0"),
        ({"id": 2}, {"size": 100, "unfilled_size": 60}, {"id": 3}, 1, "open", "0/1"),
        ({"id": 2}, {"size": 100, "unfilled_size": 60}, {"size": 40, "state": "closed"}, 1, "entry_failed", "1/1"),
    ],
)
def test_evaluate_now_sends_live_entry_outside_window(
    monkeypatch, put_result, lookup_result, close_result, expected_closes, expected_status, expected_unwind,
):
    algo, intent, db = _setup(monkeypatch, closed_legs=0)
    db.cycle = None  # no open cycle: the manual check should enter now
    algo.entry_time_ist = (datetime.now(UTC) + timedelta(hours=6)).strftime("%H:%M")  # far outside the window
    algo.sideways_filter_enabled = False
    algo.min_combined_premium_usd = 0.0
    sent: list[dict] = []
    lookups: list[str] = []

    class _EntryClient(_FakeClient):
        async def margined_positions(self):
            return []

        async def set_leverage(self, *_a):
            return None

        async def place_order(self, payload):
            sent.append(payload)
            if payload.get("reduce_only"):
                return close_result
            if payload["product_id"] == 2:
                return put_result
            return {"size": payload["size"], "unfilled_size": payload["size"], "state": "cancelled"}

        async def order_by_client_id(self, order_id):
            lookups.append(order_id)
            if lookup_result is None:
                raise HTTPException(422, "order_not_found")
            return lookup_result

    async def _live():
        return algo_engine.LIVE

    async def _zero(*_a, **_k):
        return 0.0

    async def _tick(_s):
        return 0.05

    async def _intent(*_a, **_k):
        return 99

    async def _get(*_a):
        return intent

    call_t = {"symbol": CALL, "product_id": 1, "mark_price": "500"}
    put_t = {"symbol": PUT, "product_id": 2, "mark_price": "500"}
    monkeypatch.setattr(algo_engine, "DeltaClient", _EntryClient)
    monkeypatch.setattr(algo_engine, "permission_for", lambda _a: _live)
    monkeypatch.setattr(algo_engine, "_recent_spot_move_pct", _zero)
    monkeypatch.setattr(algo_engine, "_pick_atm_straddle", lambda *a, **k: (call_t, put_t, 1000.0))
    monkeypatch.setattr(algo_engine, "public_tick_size", _tick)
    monkeypatch.setattr(algo_engine, "_commit_entry_intent", _intent)
    monkeypatch.setattr(algo_engine, "close_all_active_positions", close_all_active_positions)
    db.get = _get

    res = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object(), force_check=True))
    assert [o["side"] for o in sent] == ["sell", "sell"] + ["buy"] * expected_closes
    if expected_closes:
        assert sent[-1]["size"] == 40 and sent[-1]["reduce_only"] is True
    if "unfilled_size" not in put_result:
        assert lookups == [sent[1]["client_order_id"]]
    else:
        assert lookups == []
    assert res["status"] == "error"
    assert f"Unwind fills confirmed: {expected_unwind}" in res["message"]
    assert intent.status == expected_status
    if lookup_result is None and "unfilled_size" not in put_result:
        assert "PUT: fill unverified" in res["message"]
