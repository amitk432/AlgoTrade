import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest

from app.integrations.delta_exchange import client as delta_client
from app.services.finance_math import book_exit_price
from app.services.portfolio_services import evaluate_balance_protection
from app.workers.protection_loop import loop_interval_seconds

BOOK = {  # real shape of /v2/l2orderbook
    "buy": [{"price": "1.3", "size": 664}, {"price": "1.2", "size": 5105}],
    "sell": [{"price": "2.8", "size": 836}, {"price": "2.9", "size": 100}, {"price": "3.4", "size": 1968}],
}


def test_book_exit_price_walks_depth_for_our_size():
    assert book_exit_price(-500, BOOK) == 2.8  # fits top level
    assert book_exit_price(-900, BOOK) == pytest.approx((836 * 2.8 + 64 * 2.9) / 900)
    assert book_exit_price(700, BOOK) == pytest.approx((664 * 1.3 + 36 * 1.2) / 700)
    # deeper than the book: remainder priced at worst visible level
    assert book_exit_price(-3000, BOOK) == pytest.approx((836 * 2.8 + 100 * 2.9 + 2064 * 3.4) / 3000)
    assert book_exit_price(-10, {"sell": []}) is None


def _account():
    return SimpleNamespace(
        id=1,
        balance_protection_enabled=True,
        balance_protection_breakeven_enabled=False,
        balance_protection_trailing_enabled=False,
        balance_protection_max_loss_usd="50",
        balance_protection_last_triggered_at=None,
        balance_protection_last_reason=None,
        delta_key_encrypted="k",
    )


def test_hard_limit_triggers_on_realizable_not_quoted_pnl():
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 1}))
    # Quoted at top of book -45 (old check: hold), but walking the book to close realizes -51.
    positions = [
        {"product_id": 1, "symbol": "C-BTC-1", "size": -100, "abs_size": 100,
         "unrealized_pnl_usd": -45.0, "realizable_pnl_usd": -51.0},
    ]
    db = SimpleNamespace(flush=AsyncMock())
    result = asyncio.run(evaluate_balance_protection(db, _account(), positions, client))
    assert result is not None and result["trigger_kind"] == "max_loss"
    assert "book slippage $6.00" in result["reason"]


def test_hard_limit_holds_when_realizable_is_inside_limit():
    client = SimpleNamespace(place_order=AsyncMock())
    positions = [
        {"product_id": 1, "symbol": "C-BTC-1", "size": -100, "abs_size": 100,
         "unrealized_pnl_usd": -45.0, "realizable_pnl_usd": -49.0},
    ]
    assert asyncio.run(evaluate_balance_protection(SimpleNamespace(flush=AsyncMock()), _account(), positions, client)) is None
    client.place_order.assert_not_awaited()


def test_loop_interval_never_exceeds_user_quota_share():
    assert loop_interval_seconds(250) == 0.25
    # 3 units per poll at 30% of 66.7 units/s -> 150ms floor
    assert loop_interval_seconds(10) == pytest.approx(0.15)


def test_429_raises_rate_limited_with_reset(monkeypatch):
    transport = httpx.MockTransport(lambda req: httpx.Response(429, headers={"X-RATE-LIMIT-RESET": "3000"}))
    monkeypatch.setattr(delta_client, "_shared_client", httpx.AsyncClient(base_url="https://x", transport=transport))
    with pytest.raises(delta_client.RateLimited) as err:
        asyncio.run(delta_client._request("GET", "/v2/positions/margined"))
    assert err.value.status_code == 429 and err.value.reset_seconds == 3.0


def _trailing_account(**kw):
    acc = _account()
    acc.balance_protection_enabled = False
    acc.balance_protection_trailing_enabled = True
    acc.balance_protection_trail_activation_usd = "20"
    acc.balance_protection_trail_offset_usd = "10"
    acc.balance_protection_peak_pnl_usd = 50.0
    acc.balance_protection_locked_floor_usd = 40.0
    acc.balance_protection_position_key = "C-BTC-OLD:-100,P-BTC-OLD:-100"
    for k, v in kw.items():
        setattr(acc, k, v)
    return acc


def test_old_trailing_floor_does_not_liquidate_a_new_position_set():
    client = SimpleNamespace(place_order=AsyncMock())
    new_positions = [{"product_id": 1, "symbol": "C-BTC-NEW", "size": -100, "abs_size": 100, "unrealized_pnl_usd": -3.0}]
    acc = _trailing_account()
    assert asyncio.run(evaluate_balance_protection(SimpleNamespace(flush=AsyncMock()), acc, new_positions, client)) is None
    client.place_order.assert_not_awaited()
    assert acc.balance_protection_locked_floor_usd is None and acc.balance_protection_position_key == "C-BTC-NEW:-100"


def test_same_position_set_keeps_its_floor_and_triggers():
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 1}))
    same = [{"product_id": 1, "symbol": "C-BTC-NEW", "size": -100, "abs_size": 100, "unrealized_pnl_usd": 39.0}]
    acc = _trailing_account(balance_protection_position_key="C-BTC-NEW:-100")
    result = asyncio.run(evaluate_balance_protection(SimpleNamespace(flush=AsyncMock()), acc, same, client))
    assert result is not None and result["trigger_kind"] == "trailing_sl"


def test_permission_lookup_failure_never_blocks_a_protective_exit():
    from unittest.mock import patch

    from app.integrations.delta_exchange.client import DeltaClient
    from app.services.trading_permissions import TradingBlocked  # noqa: F401  (documents the contract)

    async def broken():
        raise ConnectionError("db down")

    c = DeltaClient("k", "s", permission=broken)
    with patch.object(delta_client, "_request", AsyncMock(return_value={"result": {"id": 1}})):
        assert asyncio.run(c.place_order({"product_id": 1, "side": "buy", "size": 1, "reduce_only": True})) == {"id": 1}
        with pytest.raises(ConnectionError):
            asyncio.run(c.place_order({"product_id": 1, "side": "sell", "size": 1}))
