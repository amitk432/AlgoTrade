"""Live exit path of evaluate_algo_cycle: a stop that only partly closes must never mark the cycle closed."""

import asyncio
from datetime import UTC, datetime, timedelta
from json import loads
from types import SimpleNamespace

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

    async def monitored_positions(self):
        return await self.margined_positions()

    async def wallet_balances(self):
        return [{"balance": "940", "available_balance": str(AVAILABLE["usd"]), "asset_symbol": "USD"}]


def _setup(monkeypatch, closed_legs: int):
    async def _tickers(*_a, **_k):
        return [{"symbol": CALL, "spot_price": "90000"}, {"symbol": PUT, "spot_price": "90000"}]

    def _enrich(raw, _tickers):
        # Combined -60 USD: past the 50 USD hard stop.
        return [{**p, "abs_size": 100, "unrealized_pnl_usd": -30.0, "mark_price": "500", "entry_price": "200"} for p in raw]

    async def _close_all(_client, positions, tag=None):
        return [{"symbol": p["symbol"], "order": {"id": f"X{i}", "side": "buy", "size": 100, "state": "closed"}}
                for i, p in enumerate(positions[:closed_legs])]

    async def _no_book(_symbol):
        return None

    algo_engine._EXIT_REJECTED_AT.clear()
    monkeypatch.setattr(algo_engine, "public_l2_orderbook", _no_book)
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


def test_full_live_exit_waits_for_actual_fills(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)
    result = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
    assert result["status"] == "exit_pending"
    assert cycle.status == "open"
    assert cycle.net_pnl_usd is None
    assert algo.total_pnl_usd == 0
    assert cycle.exit_thresholds["stop_loss_usd"] == -50.0
    exits = [o for o in loads(cycle.orders_json) if o["action"] == "EXIT"]
    assert {o["symbol"] for o in exits} == {CALL, PUT}


def test_manual_put_close_never_sends_call_exit(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)

    async def positions(self):
        return [{"symbol": CALL, "size": -100}]

    async def unexpected_close(*args, **kwargs):
        pytest.fail("Manual leg close must not trigger a combined stop")

    monkeypatch.setattr(_FakeClient, "margined_positions", positions)
    monkeypatch.setattr(algo_engine, "close_all_active_positions", unexpected_close)
    result = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
    assert result["status"] == "manual_intervention"
    assert cycle.status == "open"


def test_scheduled_entry_cannot_begin_in_adjacent_minutes(monkeypatch):
    algo, _, db = _setup(monkeypatch, closed_legs=2)
    db.cycle = None
    fixed = datetime(2026, 12, 21, 11, 15, 0, tzinfo=UTC)

    class FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed.astimezone(tz)

    monkeypatch.setattr(algo_engine, "datetime", FixedDatetime)
    for offset in (-1, 1, 4):
        algo.entry_time_ist = (fixed.astimezone(algo_engine.IST) + timedelta(minutes=offset)).strftime("%H:%M")
        result = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
        assert result["status"] == "waiting_window"


def test_explicit_manual_close_submits_remaining_leg_only(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)
    algo.combined_stop_loss_usd = 500
    algo.last_status = "manual_intervention"

    async def positions(self):
        return [{"symbol": CALL, "size": -100}]

    monkeypatch.setattr(_FakeClient, "margined_positions", positions)
    result = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object(), manual_close_cycle_id=cycle.id))
    assert result["status"] == "exit_pending"
    assert cycle.status == "open"
    assert cycle.close_reason.startswith("Manual close")
    assert [order["symbol"] for order in loads(cycle.orders_json)] == [CALL]


def test_explicit_close_rejects_stale_cycle_id(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object(), manual_close_cycle_id=cycle.id + 1))
    assert exc.value.status_code == 409
    assert cycle.status == "open"
    assert cycle.orders_json == "[]"


def test_explicit_close_paper_uses_simulated_exit(monkeypatch):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)
    algo.execution_mode = cycle.mode = "paper"
    cycle.status = "paper"
    algo.combined_stop_loss_usd = 500
    monkeypatch.setattr(algo_engine, "_build_paper_positions", lambda *_: ([
        {"symbol": CALL, "size": -100, "abs_size": 100, "entry_price": 200, "mark_price": 220, "exit_price": 220, "unrealized_pnl_usd": -2},
        {"symbol": PUT, "size": -100, "abs_size": 100, "entry_price": 200, "mark_price": 190, "exit_price": 190, "unrealized_pnl_usd": 1},
    ], False))
    result = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object(), manual_close_cycle_id=cycle.id))
    assert result["status"] == "close_manual"
    assert cycle.status == "closed"
    assert cycle.gross_pnl_usd == -1
    assert cycle.net_pnl_usd == -3
    assert algo.total_pnl_usd == -3
    assert len(loads(cycle.orders_json)) == 2


def test_reconcile_actual_manual_and_algo_exit_fills():
    from json import dumps

    from app.services.algo_fills import reconcile_fills

    start = datetime.now(UTC) - timedelta(minutes=39)
    cycle = SimpleNamespace(call_symbol=CALL, put_symbol=PUT, lots_per_leg=300,
                            entry_time_utc=start, exit_time_utc=start + timedelta(minutes=39),
                            orders_json=dumps([
                                {"action": "ENTRY", "symbol": CALL, "order_id": 1},
                                {"action": "ENTRY", "symbol": PUT, "order_id": 2},
                                {"action": "EXIT", "symbol": CALL, "order_id": 4},
                            ]))
    fills = [
        {"id": i, "order_id": i, "product_symbol": symbol, "size": 300,
         "side": side, "price": price, "commission": fee,
         "created_at": (start + timedelta(minutes=38 if side == "buy" else 0)).isoformat()}
        for i, symbol, side, price, fee in [
            (1, CALL, "sell", 84, 1.04076), (2, PUT, "sell", 48, .59472),
            (3, PUT, "buy", .8, .009912), (4, CALL, "buy", 122, 1.48204437),
        ]
    ]
    result = reconcile_fills(cycle, fills)
    assert result["gross"] == pytest.approx(2.76)
    assert result["fees"] == pytest.approx(3.12743637)
    assert result["net"] == pytest.approx(-.36743637)
    assert result["exit"] == pytest.approx(122.8)
    assert reconcile_fills(cycle, fills, allow_manual=False) is None
    assert reconcile_fills(cycle, fills[:-1]) is None


FULL = {"size": 100, "unfilled_size": 0, "state": "closed"}
AVAILABLE = {"usd": 940.0}


@pytest.mark.parametrize(
    ("put_result", "call_result", "lookup_result", "close_result", "expected_sides", "expected_status", "expected_unwind"),
    [
        # PUT (thinner book) goes first; it does not fill -> CALL is never sent, nothing to close.
        ({"size": 100, "unfilled_size": 100}, FULL, None, None, ["sell"], "entry_failed", "0/0"),
        # PUT ack ambiguous and not found -> CALL never sent; flat positions confirm nothing to close.
        ({"success": True}, FULL, None, None, ["sell"], "entry_failed", "0/0"),
        # PUT partly fills -> CALL never sent, the 40 filled PUT lots are bought back.
        ({"id": 2}, FULL, {"size": 100, "unfilled_size": 60}, {"id": 3}, ["sell", "buy"], "open", "0/1"),
        ({"id": 2}, FULL, {"size": 100, "unfilled_size": 60}, {"size": 40, "state": "closed"}, ["sell", "buy"], "entry_failed", "1/1"),
        # PUT fills, CALL rejected -> the PUT is closed immediately.
        (FULL, HTTPException(422, "insufficient_margin"), None, {"size": 100, "state": "closed"}, ["sell", "sell", "buy"], "entry_failed", "1/1"),
    ],
)
def test_live_entry_never_leaves_a_single_leg(
    monkeypatch, put_result, call_result, lookup_result, close_result, expected_sides, expected_status, expected_unwind,
):
    sent, lookups, intent, res = _run_entry(
        monkeypatch, put_result, call_result, lookup_result, close_result, call_bids=500, put_bids=200,
        verify_no_scheduled_retry=True,
    )
    assert [o["side"] for o in sent] == expected_sides
    assert sent[0]["product_id"] == 2  # thinner book first
    if expected_sides[-1] == "buy":
        assert sent[-1]["reduce_only"] is True and sent[-1]["product_id"] == 2
    assert res["status"] == "error"
    assert f"Unwind fills confirmed: {expected_unwind}" in res["message"]
    assert intent.status == expected_status
    if "sell" not in expected_sides[1:]:
        assert "CALL: not sent" in res["message"]
    if lookup_result is None and "unfilled_size" not in put_result:
        assert lookups == [sent[0]["client_order_id"]]
        assert "PUT: fill unverified" in res["message"]


@pytest.mark.parametrize(("call_bids", "put_bids"), [(500, 60), (None, 500)])
def test_live_entry_sends_nothing_when_a_book_cannot_fill_both_legs(monkeypatch, call_bids, put_bids):
    sent, _lookups, intent, res = _run_entry(monkeypatch, FULL, FULL, None, None, call_bids=call_bids, put_bids=put_bids)
    assert sent == []
    assert intent.status != "entry_failed"
    assert res["status"] == "error" and "No order placed" in res["message"]


def test_live_entry_opens_both_legs(monkeypatch):
    sent, _lookups, _intent, res = _run_entry(monkeypatch, FULL, FULL, None, None, call_bids=500, put_bids=500)
    assert [(o["side"], o["product_id"]) for o in sent] == [("sell", 1), ("sell", 2)]
    assert all(o["order_type"] == "market_order" and o["time_in_force"] == "ioc" and "limit_price" not in o for o in sent)
    assert res["status"] != "error"


def test_live_entry_sets_each_legs_max_leverage(monkeypatch):
    calls: list[tuple[int, int]] = []
    _run_entry(
        monkeypatch, FULL, FULL, None, None, call_bids=500, put_bids=500,
        max_lev={CALL: 200, PUT: 100}, lev_calls=calls,
    )
    assert sorted(calls) == [(1, 200), (2, 100)]


def test_live_entry_falls_back_to_saved_leverage_when_delta_is_silent(monkeypatch):
    calls: list[tuple[int, int]] = []
    _run_entry(monkeypatch, FULL, FULL, None, None, call_bids=500, put_bids=500, max_lev={}, lev_calls=calls)
    assert len(calls) == 2 and calls[0][1] == calls[1][1] > 0  # both legs at the algo's saved value


def test_margin_estimate_matches_deltas_order_screen():
    # Delta showed $131.29 for 300 lots/leg (0.3 BTC) at 200x with BTC at 43,763.9; fees come on top.
    async def _lev(_s):
        return 200

    algo = SimpleNamespace(lots_per_leg=300, leverage=200)
    legs = [{"symbol": s, "contract_value": 0.001, "mark_price": 0} for s in (CALL, PUT)]
    orig = algo_engine.public_max_leverage
    algo_engine.public_max_leverage = _lev
    try:
        assert asyncio.run(algo_engine.estimate_entry_margin(algo, *legs, 43763.9)) == 131.29
    finally:
        algo_engine.public_max_leverage = orig


def test_live_entry_skips_without_orders_when_balance_is_short(monkeypatch):
    AVAILABLE["usd"] = 1.0
    try:
        sent, _l, _i, res = _run_entry(monkeypatch, FULL, FULL, None, None, call_bids=500, put_bids=500)
    finally:
        AVAILABLE["usd"] = 940.0
    assert sent == []
    assert res["status"] == "skipped_insufficient_margin" and "margin needed" in res["message"]


def test_pre_entry_check_emails_when_balance_is_short(monkeypatch):
    from contextlib import asynccontextmanager

    from app.db import database

    algo = SimpleNamespace(
        id=901,
        execution_mode="live",
        is_active=True,
        user_id=3,
        owner_key="user:3",
        symbol="BTC",
        name="4:30 PM BTC | Live",
        lots_per_leg=300,
        entry_time_ist="16:30",
        expiry_mode="daily",
    )
    logs, emails = [], []

    class DB:
        async def get(self, model, _id):
            return algo if model is algo_engine.AlgoStrategy else SimpleNamespace(id=3)

    class Sessions:
        @asynccontextmanager
        async def begin(self):
            yield DB()

    async def _tickers(*_a):
        return [{"spot_price": 43763.9}]

    async def _check(*_a):
        return 131.29 + 3.0, 133.66 - 10

    async def _log(_db, _algo, kind, msg, **_k):
        logs.append((kind, msg))

    monkeypatch.setattr(database, "sessions", Sessions())
    monkeypatch.setattr(algo_engine, "resolve_user_delta_credentials", lambda _a: ("k", "s"))
    monkeypatch.setattr(algo_engine, "DeltaClient", lambda *a, **k: object())
    monkeypatch.setattr(algo_engine, "public_btc_option_tickers", _tickers)
    monkeypatch.setattr(algo_engine, "_check_entry_margin", _check)
    monkeypatch.setattr(algo_engine, "_add_log", _log)
    monkeypatch.setattr(algo_engine, "fire_action_email", lambda _acct, **kw: emails.append(kw))

    asyncio.run(algo_engine._precheck_entry_margin(901, "2026-12-16"))
    assert logs and logs[0][0] == "error" and "Entry will be skipped" in logs[0][1]
    assert len(emails) == 1 and "Not enough margin" in emails[0]["title"]
    assert (901, "2026-12-16") in algo_engine._MARGIN_SHORT_EMAILED


def _run_entry(
    monkeypatch, put_result, call_result, lookup_result, close_result, *, call_bids, put_bids,
    max_lev=None, lev_calls=None, verify_no_scheduled_retry=False,
):
    algo, intent, db = _setup(monkeypatch, closed_legs=0)
    db.cycle = None  # no open cycle: the manual check should enter now
    algo.entry_time_ist = (datetime.now(UTC) + timedelta(hours=6)).strftime("%H:%M")  # far outside the window
    algo.sideways_filter_enabled = False
    algo.min_combined_premium_usd = 0.0
    sent: list[dict] = []
    lookups: list[str] = []
    committed: list[int] = []

    class _EntryClient(_FakeClient):
        async def margined_positions(self):
            return []

        async def set_leverage(self, product_id, leverage):
            if lev_calls is not None:
                lev_calls.append((product_id, leverage))

        async def place_order(self, payload):
            assert committed == [99], "An exchange order requires a committed entry intent"
            sent.append(payload)
            if payload.get("reduce_only"):
                return close_result
            result = put_result if payload["product_id"] == 2 else call_result
            if isinstance(result, BaseException):
                raise result
            return result

        async def order_by_client_id(self, order_id):
            lookups.append(order_id)
            if lookup_result is None:
                raise HTTPException(422, "order_not_found")
            return lookup_result

    async def _live():
        return algo_engine.LIVE

    async def _zero(*_a, **_k):
        return 0.0

    async def _intent(*_a, **_k):
        committed.append(99)
        return 99

    async def _get(*_a):
        return intent

    async def _book(symbol):
        bids = call_bids if symbol == CALL else put_bids
        # All bids are below the former 5% limit, but market orders can execute against them.
        return None if bids is None else {"buy": [{"price": "400", "size": bids}], "sell": []}

    async def _max_lev(symbol):
        return (max_lev or {}).get(symbol)

    call_t = {"symbol": CALL, "product_id": 1, "mark_price": "500"}
    put_t = {"symbol": PUT, "product_id": 2, "mark_price": "500"}
    monkeypatch.setattr(algo_engine, "public_max_leverage", _max_lev)
    monkeypatch.setattr(algo_engine, "DeltaClient", _EntryClient)
    monkeypatch.setattr(algo_engine, "permission_for", lambda _a: _live)
    monkeypatch.setattr(algo_engine, "_recent_spot_move_pct", _zero)
    monkeypatch.setattr(algo_engine, "_pick_atm_straddle", lambda *a, **k: (call_t, put_t, 1000.0))
    monkeypatch.setattr(algo_engine, "public_l2_orderbook", _book)
    monkeypatch.setattr(algo_engine, "_commit_entry_intent", _intent)
    monkeypatch.setattr(algo_engine, "close_all_active_positions", close_all_active_positions)
    db.get = _get

    res = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object(), force_check=True))
    if verify_no_scheduled_retry:
        assert res["status"] == "error"
        ist_now = datetime.now(algo_engine.IST)
        assert algo.last_entered_date_ist == ist_now.date().isoformat()
        algo.entry_time_ist = ist_now.strftime("%H:%M")
        prior_orders = list(sent)
        later = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
        assert later["status"] == "waiting_window"
        assert sent == prior_orders
    if not sent:
        assert committed == []  # no intent row when nothing is sent
    return sent, lookups, intent, res


@pytest.mark.parametrize("mode", ["paper", "live"])
def test_only_a_paper_stop_waits_out_a_price_spike(monkeypatch, mode):
    algo, cycle, db = _setup(monkeypatch, closed_legs=2)
    # Buy-back P&L is -60 (past the -50 stop), but the mark price sits at the entry price.
    legs = [{"symbol": s, "size": -100, "abs_size": 100, "unrealized_pnl_usd": -30.0, "mark_price": "200",
             "entry_price": "200", "exit_price": 500} for s in (CALL, PUT)]
    monkeypatch.setattr(algo_engine, "_build_paper_positions", lambda *_a: (legs, False))
    monkeypatch.setattr(algo_engine, "_enrich_positions", lambda *_a: legs)
    clock = [100.0]
    monkeypatch.setattr(algo_engine, "monotonic", lambda: clock[0])
    algo_engine._SPIKE_SINCE.clear()
    algo.execution_mode = cycle.mode = mode

    def tick():
        return asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))["status"]

    if mode == "live":
        assert tick() == "exit_pending"
        return
    for clock[0] in (100.0, 102.0, 104.9):
        tick()
        assert cycle.status == "open"
    assert sum(getattr(o, "event_type", "") == "spike_hold" for o in db.added) == 1
    clock[0] = 105.0
    tick()
    assert cycle.status == "closed" and "hard stop-loss" in cycle.close_reason
    assert not algo_engine._SPIKE_SINCE
