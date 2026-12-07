"""Every exchange mutation goes through DeltaClient; these pin the permission table at that chokepoint."""

import asyncio
from unittest.mock import AsyncMock, patch

import pytest

from app.integrations.delta_exchange import client as delta_client
from app.integrations.delta_exchange.client import DeltaClient
from app.services.trading_permissions import TradingBlocked, allowed, normalize_mode

ENTRY = {"product_id": 1, "side": "sell", "size": 10, "order_type": "market_order"}
EXIT = {**ENTRY, "side": "buy", "reduce_only": True}


def _client(mode):
    async def loader():
        return mode

    return DeltaClient("k", "s", permission=loader if mode else None)


def _run(coro):
    return asyncio.run(coro)


@pytest.mark.parametrize(
    "mode,payload,ok",
    [
        ("live", ENTRY, True),
        ("live", EXIT, True),
        ("close_only", ENTRY, False),  # nothing exposure-increasing
        ("close_only", EXIT, True),  # protective exits keep working
        ("close_only", {**ENTRY, "reduce_only": "true"}, False),  # only a real boolean counts
        ("read_only", EXIT, False),
        (None, EXIT, False),  # client built without a permission loader fails closed
    ],
)
def test_place_order_permission(mode, payload, ok):
    with patch.object(delta_client, "_request", AsyncMock(return_value={"result": {"id": 7}})) as req:
        if ok:
            assert _run(_client(mode).place_order(payload)) == {"id": 7}
            req.assert_awaited_once()
        else:
            with pytest.raises(TradingBlocked) as err:
                _run(_client(mode).place_order(payload))
            assert err.value.status_code == 403
            req.assert_not_awaited()  # never reaches the exchange


def test_close_only_cancels_entries_but_preserves_protective_orders():
    orders = [
        {"id": 1, "reduce_only": False, "stop_order_type": None},  # pending entry
        {"id": 2, "reduce_only": True, "stop_order_type": None},  # protective exit
        {"id": 3, "reduce_only": False, "stop_order_type": "stop_loss_order"},
    ]
    c = _client("close_only")
    with patch.object(c, "open_orders", AsyncMock(return_value=orders)), patch.object(
        delta_client, "_request", AsyncMock(return_value={"result": {"ok": True}})
    ) as req:
        assert _run(c.cancel_order(1, 9)) == {"ok": True}
        for protected in (2, 3, 404):  # unknown order id is treated as protective
            with pytest.raises(TradingBlocked):
                _run(c.cancel_order(protected, 9))
        assert req.await_count == 1


def test_edit_and_leverage_need_live():
    for action in ("edit_order", "set_leverage"):
        assert allowed("live", action)
        assert not allowed("close_only", action)
        assert not allowed("read_only", action)
    with patch.object(delta_client, "_request", AsyncMock()) as req:
        with pytest.raises(TradingBlocked):
            _run(_client("close_only").set_leverage(1, 50))  # must raise, not be swallowed as best-effort
        req.assert_not_awaited()


def test_unknown_or_missing_mode_is_never_live():
    assert normalize_mode(None) == "close_only"
    assert normalize_mode("LIVE") == "close_only"
    assert normalize_mode("live") == "live"
    assert not allowed("garbage", "place_order", reduce_only=True)


def test_emergency_cancel_leaves_protective_orders_and_reports_failures():
    import asyncio

    from fastapi import HTTPException

    from app.services.portfolio_services import cancel_opening_orders

    orders = [
        {"id": 1, "product_id": 10, "product_symbol": "C-BTC-1", "side": "sell", "size": 100},  # opening limit
        {"id": 2, "product_id": 10, "product_symbol": "C-BTC-1", "reduce_only": True},  # protective close
        {"id": 3, "product_id": 11, "product_symbol": "P-BTC-1", "stop_order_type": "stop_loss_order"},  # stop
        {"id": 4, "product_id": 12, "product_symbol": "P-BTC-2", "side": "buy", "size": 5},  # opening, cancel fails
    ]
    cancelled_ids = []

    class Client:
        async def open_orders(self):
            return orders

        async def cancel_order(self, order_id, product_id):
            if order_id == 4:
                raise HTTPException(422, "order not found")
            cancelled_ids.append(order_id)
            return {"id": order_id}

    cancelled, errors = asyncio.run(cancel_opening_orders(Client()))
    assert cancelled_ids == [1]
    assert [c["id"] for c in cancelled] == [1]
    assert errors == ["cancel P-BTC-2 #4: order not found"]
