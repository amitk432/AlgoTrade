"""Unit tests for Delta WS market feed caching, L2 depth normalization, and slippage-aware exit triggers."""

import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.integrations.delta_exchange import client as delta_client
from app.integrations.delta_exchange.ws_feed import DeltaMarketFeed, market_feed
from app.models.algo_models import AlgoStrategy, AlgoTradeCycle
from app.services import algo_engine
from app.services.finance_math import book_exit_price
from app.services.portfolio_services import evaluate_balance_protection
from app.workers import algo_loop


@pytest.fixture(autouse=True)
def _clean_ws_and_caches():
    feed = market_feed()
    feed.clear()
    delta_client._TICKER_CACHE.clear()
    delta_client._BOOK_CACHE.clear()
    yield
    feed.clear()
    delta_client._TICKER_CACHE.clear()
    delta_client._BOOK_CACHE.clear()


def test_ws_l2_limit_price_normalization_and_book_exit_price():
    feed = DeltaMarketFeed()
    assert feed.ingest_message(
        {
            "type": "l2_orderbook",
            "symbol": "C-BTC-45000-181226",
            "product_id": 101,
            "buy": [{"limit_price": "195.0", "size": 100}],
            "sell": [{"limit_price": "205.0", "size": 100}, {"limit_price": "220.0", "size": 300}],
        }
    )
    book = feed.fresh_l2_orderbook("C-BTC-45000-181226")
    assert book is not None
    # Short 200 lots walks 100 @ 205.0 + 100 @ 220.0 = 212.5 avg buy-back
    assert book_exit_price(-200, book) == pytest.approx(212.5)
    # Direct raw Delta WS level with only `limit_price` also works without normalization
    raw_ws_book = {"sell": [{"limit_price": "10.0", "size": 50}, {"limit_price": "12.0", "size": 50}]}
    assert book_exit_price(-100, raw_ws_book) == pytest.approx(11.0)


def test_public_l2_and_spot_prefer_fresh_ws_over_rest(monkeypatch):
    feed = market_feed()
    feed.ingest_message(
        {
            "type": "v2/ticker",
            "symbol": "BTCUSD",
            "spot_price": "45123.45",
            "quotes": {},
        }
    )
    feed.ingest_message(
        {
            "type": "v2/ticker",
            "symbol": "C-BTC-45000-181226",
            "mark_price": "200.5",
            "quotes": {"best_bid": "199.0", "best_ask": "202.0"},
        }
    )
    feed.ingest_message(
        {
            "type": "l2_orderbook",
            "symbol": "C-BTC-45000-181226",
            "buy": [{"limit_price": "199.0", "size": 500}],
            "sell": [{"limit_price": "202.0", "size": 500}],
        }
    )

    rest_calls: list[str] = []

    async def fake_request(method, path, **_kwargs):
        rest_calls.append(path)
        return {"result": [{"symbol": "C-BTC-45000-181226", "mark_price": "180.0", "quotes": {"best_ask": "182.0"}}]}

    monkeypatch.setattr(delta_client, "_request", fake_request)

    spot = asyncio.run(delta_client.public_btc_spot())
    book = asyncio.run(delta_client.public_l2_orderbook("C-BTC-45000-181226"))
    tickers = asyncio.run(delta_client.public_option_tickers("BTC"))

    assert spot == 45123.45
    assert book is not None and book["sell"][0]["price"] == "202.0"
    # Only /v2/tickers chain download ran; /v2/tickers/BTCUSD and /v2/l2orderbook were served from WS cache
    assert rest_calls == ["/v2/tickers"]
    assert tickers[0]["quotes"]["best_ask"] == "202.0"
    assert tickers[0]["mark_price"] == "200.5"


def test_balance_protection_breakeven_floor_triggers_on_realizable_slippage():
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 11}))
    account = SimpleNamespace(
        id=9,
        balance_protection_enabled=True,
        balance_protection_max_loss_usd="50",
        balance_protection_breakeven_enabled=True,
        balance_protection_breakeven_activation_usd="10",
        balance_protection_breakeven_unit="usd",
        balance_protection_breakeven_profit_usd="1",
        balance_protection_trailing_enabled=False,
        balance_protection_peak_pnl_usd=10.2,
        balance_protection_locked_floor_usd=5.05,
        balance_protection_position_key="C-BTC-44500:-200",
        balance_protection_last_triggered_at=None,
        balance_protection_last_reason=None,
        delta_key_encrypted="k",
    )
    # Top-of-book still shows +$6.00, but walking the L2 book shows actual close P&L is +$4.90 <= +$5.05 floor.
    positions = [
        {
            "product_id": 1,
            "symbol": "C-BTC-44500",
            "size": -200,
            "abs_size": 200,
            "entry_price": 300.0,
            "mark_price": 270.0,
            "spot_price": 44800.0,
            "unrealized_pnl_usd": 6.0,
            "realizable_pnl_usd": 4.9,
        }
    ]
    res = asyncio.run(evaluate_balance_protection(SimpleNamespace(flush=AsyncMock()), account, positions, client))
    assert res is not None and res["trigger_kind"] == "breakeven_sl"
    client.place_order.assert_awaited_once()


def test_algo_cycle_triggers_breakeven_early_when_ws_l2_depth_slips(monkeypatch):
    call_sym, put_sym = "C-BTC-44500-181226", "P-BTC-44500-181226"
    # Populate WS L2 book where 200 lots walks asks slightly higher -> P&L drops below +$5.05 floor
    market_feed().ingest_message(
        {
            "type": "l2_orderbook",
            "symbol": call_sym,
            "buy": [{"limit_price": "350.0", "size": 500}],
            "sell": [{"limit_price": "355.0", "size": 100}, {"limit_price": "375.0", "size": 200}],
        }
    )
    market_feed().ingest_message(
        {
            "type": "l2_orderbook",
            "symbol": put_sym,
            "buy": [{"limit_price": "200.0", "size": 500}],
            "sell": [{"limit_price": "205.0", "size": 500}],
        }
    )

    async def _tickers(*_a, **_k):
        return [{"symbol": call_sym, "spot_price": "44800"}, {"symbol": put_sym, "spot_price": "44800"}]

    def _enrich(raw, _tickers):
        # Top-of-book asks: CALL 355 (-55 * 0.2 = -$11), PUT 205 (+85 * 0.2 = +$17) -> +$6.00 (above $5.05 floor).
        # Walked WS CALL ask avg = (100*355 + 100*375)/200 = 365 (-65 * 0.2 = -$13) + PUT +$17 = +$4.00 (<= $5.05!).
        return [
            {**raw[0], "abs_size": 200, "entry_price": 300.0, "mark_price": 355.0, "exit_price": 355.0, "unrealized_pnl_usd": -11.0, "contract_value": 0.001},
            {**raw[1], "abs_size": 200, "entry_price": 290.0, "mark_price": 205.0, "exit_price": 205.0, "unrealized_pnl_usd": 17.0, "contract_value": 0.001},
        ]

    class _Client:
        def __init__(self, *_a, **_k):
            pass

        async def margined_positions(self):
            return [{"symbol": call_sym, "size": -200}, {"symbol": put_sym, "size": -200}]

        monitored_positions = margined_positions

        async def wallet_balances(self):
            return [{"balance": "1004", "available_balance": "1004", "asset_symbol": "USD"}]

    async def _close_all(_client, positions, tag=None):
        return [{"symbol": p["symbol"], "order": {"id": f"X{i}", "side": "buy", "size": 200, "state": "closed"}} for i, p in enumerate(positions)]

    monkeypatch.setattr(algo_engine, "public_btc_option_tickers", _tickers)
    monkeypatch.setattr(algo_engine, "_enrich_positions", _enrich)
    monkeypatch.setattr(algo_engine, "_estimate_positions_roundtrip_fee_usd", lambda _p: 4.05)
    monkeypatch.setattr(algo_engine, "close_all_active_positions", _close_all)
    monkeypatch.setattr(algo_engine, "resolve_user_delta_credentials", lambda _a: ("k", "s"))
    monkeypatch.setattr(algo_engine, "permission_for", lambda _a: None)
    monkeypatch.setattr(algo_engine, "DeltaClient", _Client)
    monkeypatch.setattr(algo_engine, "fire_action_email", lambda *a, **k: None)

    algo = AlgoStrategy(
        id=13, owner_key="operator", name="11:00 AM BTC", strategy_type="btc_atm_straddle", is_active=True,
        execution_mode="live", symbol="BTC", expiry_mode="daily", entry_time_ist="11:00", exit_time_ist="17:30",
        exit_next_day=True, active_days_json="[0,1,2,3,4,5,6]", lots_per_leg=200,
        combined_stop_loss_usd=50.0, combined_sl_unit="usd", combined_take_profit_usd=50.0, combined_tp_unit="usd",
        trailing_sl_enabled=False, trailing_sl_activate_usd=20.0, trailing_sl_offset_usd=10.0,
        breakeven_enabled=True, move_sl_to_breakeven_usd=10.0, breakeven_unit="usd", breakeven_buffer_usd=1.0,
        trailing_peak_pnl_usd=10.2, trailing_floor_pnl_usd=5.05, total_runs=1, total_pnl_usd=0.0,
    )
    cycle = AlgoTradeCycle(
        id=160, algo_id=13, algo_name="11:00 AM BTC", owner_key="operator", mode="live", status="open",
        call_symbol=call_sym, put_symbol=put_sym, lots_per_leg=200,
        entry_time_utc=datetime.now(UTC) - timedelta(hours=2), starting_capital_usd=1000.0, orders_json="[]",
    )
    db = SimpleNamespace(scalar=AsyncMock(return_value=cycle), add=lambda _x: None, flush=AsyncMock())
    res = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, object()))
    assert res["status"] == "exit_pending"
    assert cycle.status == "open"
    assert "floor" in cycle.close_reason
    assert cycle.exit_thresholds["samples"][-1]["pnl_usd"] == 4.0


def test_algo_loop_respects_hp_min_interval_override(monkeypatch):
    monkeypatch.setenv("ALGO_LOOP_MIN_INTERVAL_MS", "200")
    monkeypatch.setenv("ALGO_LOOP_INTERVAL_MS", "250")
    assert algo_loop.loop_interval_seconds() == pytest.approx(0.25)
    assert algo_loop.loop_interval_seconds(100) == pytest.approx(0.2)


def test_public_book_coalesces_concurrent_checks(monkeypatch):
    request = AsyncMock(return_value={"result": {"sell": [{"size": 1, "price": "12"}]}})
    monkeypatch.setattr(delta_client, "_request", request)
    monkeypatch.setattr(delta_client, "_spend_public", lambda cost: True)

    async def read():
        books = await asyncio.gather(*(delta_client.public_l2_orderbook("C-BTC") for _ in range(6)))
        assert all(book == books[0] for book in books)
        request.assert_awaited_once()
        assert not delta_client._BOOK_INFLIGHT

    asyncio.run(read())


def test_market_wakeup_survives_pacing_and_expired_symbols_are_removed():
    async def check():
        feed = DeltaMarketFeed()
        feed.enabled = True
        feed._ws = object()
        feed._market_event = asyncio.Event()
        feed._wanted_at["C-BTC"] = 1
        feed.ingest_message({"symbol": "C-BTC", "type": "l2_orderbook"})
        assert await feed.wait_for_update(0.01)
        assert not feed._market_event.is_set()
        assert not feed._desired_option_symbols(200)
        assert feed.fresh_l2_orderbook("C-BTC") is None

    asyncio.run(check())
