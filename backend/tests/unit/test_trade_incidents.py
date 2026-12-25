"""Regressions for the Dec 2026 incidents: cycle #233 (missed TP, stuck Active) and #244 (stop overshoot)."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest

from app.core.config import Settings
from app.integrations.delta_exchange import client as delta_client
from app.integrations.delta_exchange.client import DeltaClient, RateLimited
from app.integrations.delta_exchange.ws_feed import DeltaMarketFeed, market_feed
from app.models.algo_models import AlgoStrategy, AlgoTradeCycle
from app.services import algo_engine
from app.services.algo_fills import reconcile_fills
from app.services.finance_math import book_exit_price

CALL, PUT = "C-BTC-48200-241226", "P-BTC-48200-241226"
START = datetime(2026, 12, 24, 11, 0, 2, tzinfo=UTC)


@pytest.fixture(autouse=True)
def _clean():
    def clear():
        market_feed().clear()
        for cache in (delta_client._TICKER_CACHE, delta_client._POSITIONS_CACHE, delta_client._POSITIONS_PAUSED_UNTIL,
                      algo_engine._EXIT_REJECTED_AT, algo_engine._SPIKE_SINCE):
            cache.clear()
    clear()
    yield
    clear()


def _cycle(orders=None, **kw):
    base = {"id": 233, "call_symbol": CALL, "put_symbol": PUT, "lots_per_leg": 472, "call_lots": 328, "put_lots": 472,
            "entry_time_utc": START, "exit_time_utc": None, "entry_spot_usd": 48235.0, "close_reason": None,
            "orders_json": json.dumps(orders or [
                {"action": "ENTRY", "symbol": CALL, "order_id": 1, "order_uid": "u-call", "price": 85},
                {"action": "ENTRY", "symbol": PUT, "order_id": 2, "order_uid": "u-put", "price": 76},
            ])}
    return SimpleNamespace(**{**base, **kw})


def _fill(i, symbol, side, size, price, minutes=0):
    return {"id": f"f{i}", "order_id": i, "product_symbol": symbol, "side": side, "size": str(size), "price": str(price),
            "commission": "0.5", "created_at": (START + timedelta(minutes=minutes)).isoformat()}


ENTRY_FILLS = [_fill(1, CALL, "sell", 328, 85), _fill(2, PUT, "sell", 472, 76)]


def test_balanced_cycle_closed_by_hand_in_the_delta_app_reconciles():
    fills = [*ENTRY_FILLS, _fill(8, CALL, "buy", 328, 40, 33), _fill(9, PUT, "buy", 472, 20, 33)]
    result = reconcile_fills(_cycle(), fills)
    assert result is not None, "different CE/PE lots kept the cycle Active forever"
    assert result["gross"] == pytest.approx((85 - 40) * 0.328 + (76 - 20) * 0.472)
    assert result["orders"][0]["order_uid"] == "u-call"


def test_cycle_held_to_expiry_closes_at_the_official_payoff():
    settled = datetime(2026, 12, 24, 12, 0, tzinfo=UTC)
    result = reconcile_fills(_cycle(), ENTRY_FILLS, settlements={CALL: (111.9, settled), PUT: (0.0, settled)})
    assert result["gross"] == pytest.approx((85 - 111.9) * 0.328 + 76 * 0.472)
    assert result["exit_time"] == settled
    assert reconcile_fills(_cycle(), ENTRY_FILLS) is None  # no settlement, no invented close


def _legs(mark):
    return [{"entry_price": 80.0, "mark_price": mark, "size": -400, "contract_value": 0.001}] * 2


def test_take_profit_counts_mark_pnl_only_when_most_of_it_is_executable():
    # Mark shows +$40 while asks allow +$29.29 (92% of a $31.876 target): bank it.
    assert algo_engine.take_profit_pnl(_legs(30.0), 29.29, 29.29, 31.876) == pytest.approx(40.0)
    # The same mark with an untradeable ask must not dump the position for a fraction of the target.
    assert algo_engine.take_profit_pnl(_legs(30.0), 5.0, 5.0, 31.876) == 5.0
    decision = algo_engine.evaluate_trailing_stop_loss(
        trailing_enabled=False, activate_usd=0, offset_usd=0, hard_sl_usd=31.876, hard_tp_usd=31.876,
        peak_pnl_usd=None, current_pnl_usd=29.29, tp_pnl_usd=40.0)
    assert decision["action"] == "close_tp"
    # A stop always uses the executable value, whatever the mark says.
    decision = algo_engine.evaluate_trailing_stop_loss(
        trailing_enabled=False, activate_usd=0, offset_usd=0, hard_sl_usd=30, hard_tp_usd=30,
        peak_pnl_usd=None, current_pnl_usd=-31.0, tp_pnl_usd=40.0)
    assert decision["action"] == "close_sl"


def _stop(pnl, peak=None, **kw):
    return algo_engine.evaluate_trailing_stop_loss(
        trailing_enabled=False, activate_usd=0, offset_usd=0, hard_sl_usd=34.68, hard_tp_usd=52.02,
        peak_pnl_usd=peak, current_pnl_usd=pnl, **kw)


def test_paper_stop_rides_out_a_brief_ask_spike_like_cycle_243():
    guard = algo_engine.spike_guard
    fine, breached = _legs(90.0), _legs(130.0)  # mark P&L -$8 and -$40 against a -$34.68 stop
    stop = _stop(-86.0)
    held = guard("paper", 243, stop, fine, 100.0)
    assert (held["action"], held["floor_pnl_usd"], held["active_rule"]) == ("hold", None, None)
    assert guard("paper", 243, stop, fine, 104.9)["action"] == "hold"
    assert guard("paper", 243, stop, fine, 105.0)["action"] == "close_sl"  # never waits longer than 5s

    assert guard("paper", 243, stop, fine, 200.0)["action"] == "hold"
    assert guard("paper", 243, _stop(5.0), fine, 202.0)["action"] == "hold"  # recovered: the timer restarts
    assert guard("paper", 243, stop, fine, 206.0)["action"] == "hold"
    assert guard("paper", 243, stop, breached, 206.5)["action"] == "close_sl"  # mark confirms: no wait
    assert guard("paper", 243, stop, _legs(None), 300.0)["action"] == "close_sl"  # no mark: no wait
    assert guard("live", 243, stop, fine, 300.0) is stop  # live stops are unchanged

    breakeven = _stop(3.6, peak=21.0, breakeven_enabled=True, breakeven_activate_usd=20.0, breakeven_buffer_usd=8.2)
    held = guard("paper", 243, breakeven, _legs(65.0), 400.0)  # mark +$12, floor +$8.20
    assert (held["action"], held["floor_pnl_usd"], held["active_rule"]) == ("hold", 8.2, "breakeven")


def _exit_client(orders):
    async def order_by_id(order_id):
        return orders[order_id]
    return SimpleNamespace(order_by_id=order_by_id)


def _exit_state(orders, positions, age_seconds):
    now = datetime.now(UTC)
    sent = (now - timedelta(seconds=age_seconds)).isoformat()
    cycle = _cycle([{"action": "EXIT", "symbol": s, "order_id": i, "time_utc": sent} for s, i in ((CALL, 11), (PUT, 12))])
    return asyncio.run(algo_engine._exit_progress(_exit_client(orders), cycle, positions, now))


def test_part_filled_exit_is_resent_for_the_remainder_only():
    orders = {11: {"state": "closed", "size": 328, "unfilled_size": 0},
              12: {"state": "cancelled", "size": 472, "unfilled_size": 172}}
    # 500 PUT lots on the account: 172 are this cycle's, the rest are a manual position.
    positions = [{"symbol": PUT, "size": -500}]
    assert _exit_state(orders, positions, 1) == ([], True)
    due, waiting = _exit_state(orders, positions, 6)
    assert [(p["symbol"], p["size"]) for p in due] == [(PUT, -172)] and not waiting


def test_filled_exit_never_closes_a_later_manual_position():
    orders = {11: {"state": "closed", "size": 328, "unfilled_size": 0}, 12: {"state": "closed", "size": 472, "unfilled_size": 0}}
    assert _exit_state(orders, [{"symbol": PUT, "size": -472}], 60) == ([], False)


def test_paper_leg_missing_from_the_chain_is_not_closed_at_its_entry_price():
    expiry = (datetime.now(UTC) + timedelta(days=2)).strftime("%d%m%y")
    call, put = f"C-BTC-48000-{expiry}", f"P-BTC-48000-{expiry}"
    orders = [{"action": "ENTRY", "symbol": s, "size": 100, "price": 500} for s in (call, put)]
    cycle = _cycle(orders, call_symbol=call, put_symbol=put)
    quotes = {call: {"symbol": call, "mark_price": "900", "spot_price": "48900"}}
    assert algo_engine._build_paper_positions(cycle, quotes) == ([], False)

    old_call, old_put = "C-BTC-48000-010126", "P-BTC-48000-010126"
    orders = [{"action": "ENTRY", "symbol": s, "size": 100, "price": 500} for s in (old_call, old_put)]
    positions, expired = algo_engine._build_paper_positions(_cycle(orders, call_symbol=old_call, put_symbol=old_put), quotes)
    assert expired
    assert sum(p["unrealized_pnl_usd"] for p in positions) == pytest.approx((500 - 900 + 500) * 0.1, abs=0.001)


BOOK = {"type": "ob_l2", "sy": CALL, "a": [["276.0", "100"], ["279.0", "300"]], "b": [["261.0", "23849"]], "lts": 1, "ts": 2}
TICKER = {"type": "ticker", "sy": CALL, "sp": "49874.2", "ts": 1, "d": [{
    "s": CALL, "i": 173081, "m": "271.1", "q": ["289", "14003", "286.9", "21", None],
    "g": ["0.56", "0.0006", "0.11", "-787.7", "3.9"]}]}


def test_current_delta_stream_format_values_a_trade_without_rest():
    feed = market_feed()
    assert delta_client.streamed_leg_tickers("BTC", (CALL,)) is None
    for message in (BOOK, TICKER, {"type": "spot_price", "sy": ".DEXBTUSD", "p": 49869}):
        assert feed.ingest_message(message)
    assert book_exit_price(-200, feed.fresh_l2_orderbook(CALL)) == pytest.approx(277.5)
    assert delta_client.streamed_leg_tickers("BTC", (CALL,)) is None  # contract details not downloaded yet
    delta_client._TICKER_CACHE["options:BTC"] = (0.0, [{"symbol": CALL, "contract_value": "0.001", "mark_price": "1"}])
    row = delta_client.streamed_leg_tickers("BTC", (CALL,))[0]
    assert (row["quotes"]["best_ask"], row["quotes"]["best_bid"], row["mark_price"]) == ("276.0", "261.0", "271.1")
    assert float(row["spot_price"]) == 49869 and row["contract_value"] == "0.001"
    assert row["greeks"]["theta"] == "-787.7"


def test_each_channel_is_subscribed_in_its_own_frame_and_rejections_are_logged(caplog):
    sent = []

    class Ws:
        async def send(self, raw):
            sent.append(json.loads(raw))

    feed = DeltaMarketFeed()
    asyncio.run(feed._send_channels(Ws(), "subscribe", {CALL}, spots=True))
    assert all(len(m["payload"]["channels"]) == 1 for m in sent)
    assert {m["payload"]["channels"][0]["name"] for m in sent} == {"ticker", "ob_l2", "spot_price"}
    assert not feed.ingest_message({"type": "error", "message": "Subscription forbidden: Invalid channel array"})
    assert "Subscription forbidden" in caplog.text


def test_retired_websocket_host_in_a_deployed_env_file_is_upgraded():
    url = Settings(api_token="t", database_url="postgresql://u:p@h/d", delta_ws_url="wss://socket.india.delta.exchange").delta_ws_url
    assert url == "wss://public-socket.india.delta.exchange"


def test_algos_on_one_account_share_position_polls_and_ride_out_a_rate_limit(monkeypatch):
    calls = []

    async def request(method, path, **_):
        calls.append(path)
        await asyncio.sleep(0.01)
        if len(calls) > 1:
            raise RateLimited(5)
        return {"result": [{"size": -1}]}

    monkeypatch.setattr(delta_client, "_request", request)

    async def run():
        rows = await asyncio.gather(*(DeltaClient("k", "s").monitored_positions() for _ in range(6)))
        assert calls == ["/v2/positions/margined"] and all(r == [{"size": -1}] for r in rows)
        stamp, data = delta_client._POSITIONS_CACHE["k"]
        delta_client._POSITIONS_CACHE["k"] = (stamp - 1, data)
        assert await DeltaClient("k", "s").monitored_positions() == data  # 429: last snapshot still guards the stop
        assert await DeltaClient("k", "s").monitored_positions() == data
        assert len(calls) == 2  # and Delta is left alone until its limit resets
        delta_client._POSITIONS_CACHE["k"] = (stamp - 10, data)
        with pytest.raises(RateLimited):
            await DeltaClient("k", "s").monitored_positions()

    asyncio.run(run())


def test_slow_paper_algos_do_not_delay_a_live_stop(monkeypatch):
    from contextlib import asynccontextmanager

    from app.db import database

    open_rows = [SimpleNamespace(algo_id=i, mode="live" if i == 9 else "paper") for i in range(1, 10)]

    class DB:
        def __init__(self):
            self.results = [[], open_rows]

        async def execute(self, _stmt):
            rows = self.results.pop(0)
            return SimpleNamespace(all=lambda: rows)

    @asynccontextmanager
    async def sessions():
        yield DB()

    evaluated = []

    async def run_one(algo_id):
        evaluated.append(algo_id)
        await asyncio.sleep(0 if algo_id == 9 else 1)
        return True

    monkeypatch.setattr(database, "sessions", sessions)
    monkeypatch.setattr(algo_engine, "_run_one_algo", run_one)
    monkeypatch.setattr(algo_engine, "_IDLE_SCAN_UNTIL", 0.0)
    monkeypatch.setattr(algo_engine, "TICK_WAIT_SECONDS", 0.02)

    async def run():
        for _ in range(3):
            assert await algo_engine.run_active_algos_tick(wait_all=False) > 0

    asyncio.run(run())
    assert evaluated[0] == 9 and evaluated.count(9) == 3
    assert all(evaluated.count(i) <= 1 for i in range(1, 9))  # never evaluated twice at once


def test_every_trade_has_a_uuid_that_is_never_serialized():
    algo = SimpleNamespace(id=1, name="A", owner_key="u", execution_mode="paper", lots_per_leg=1)
    legs = ({"symbol": CALL}, {"symbol": PUT})
    order = {"action": "ENTRY", "symbol": CALL, "order_uid": "secret-order-uid"}
    cycles = [algo_engine._new_cycle(algo, *legs, 1.0, 1.0, START, 1.0, orders=[order], leverage=(1, 1)) for _ in range(2)]
    assert UUID(cycles[0].trade_uid).version == 4 and cycles[0].trade_uid != cycles[1].trade_uid
    for cycle in cycles:
        cycle.gross_pnl_usd = cycle.fees_usd = cycle.net_pnl_usd = 0.0
        payload = repr(algo_engine.serialize_cycle(cycle))
        assert cycle.trade_uid not in payload and "secret-order-uid" not in payload
    assert AlgoTradeCycle.__table__.c.trade_uid.unique


def test_a_trade_keeps_the_settings_it_was_opened_with():
    algo = AlgoStrategy(id=1, name="A", owner_key="u", execution_mode="paper", lots_per_leg=1,
                        combined_stop_loss_usd=40.0, combined_sl_unit="percent", trailing_sl_enabled=True)
    cycle = algo_engine._new_cycle(algo, {"symbol": CALL}, {"symbol": PUT}, 1.0, 1.0, START, 1.0, orders=[], leverage=(1, 1))
    algo.combined_stop_loss_usd, algo.trailing_sl_enabled = 90.0, False
    cycle.gross_pnl_usd = cycle.fees_usd = cycle.net_pnl_usd = 0.0
    saved = algo_engine.serialize_cycle(cycle)["entry_settings"]
    assert (saved["combined_stop_loss_usd"], saved["combined_sl_unit"], saved["trailing_sl_enabled"]) == (40.0, "percent", True)


def test_breakeven_never_locks_above_the_best_pnl_like_cycle_177():
    be = {"breakeven_enabled": True, "breakeven_activate_usd": 3.0, "breakeven_buffer_usd": 1.0, "estimated_fees_usd": 3.05}
    early = _stop(3.0, peak=3.0, **be)  # was closed here: "$3.00 dropped below $4.05 (peak $3.00)"
    assert (early["action"], early["floor_pnl_usd"], early["active_rule"]) == ("hold", None, None)
    assert _stop(-34.68, peak=3.0, **be)["action"] == "close_sl"  # the hard stop still guards it
    assert _stop(5.0, peak=5.0, **be)["floor_pnl_usd"] == 4.05
    assert _stop(4.0, peak=5.0, **be)["action"] == "close_trailing_sl"
    # Fees grew past the peak while falling: a stop that was already locked must still fire.
    be["estimated_fees_usd"] = 4.2
    assert _stop(4.0, peak=5.0, locked_floor_usd=4.05, **be)["action"] == "close_trailing_sl"
