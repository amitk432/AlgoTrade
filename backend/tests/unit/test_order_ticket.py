"""The order ticket sells both legs at the leverage algo entries use, and sends nothing without quotes."""

import asyncio

import pytest
from fastapi import HTTPException

from app.routes import portfolio_route
from app.schemas.portfolio_schemas import LiveStraddleOrderRequest


def _run(monkeypatch, tickers, **overrides):
    calls = []

    class Delta:
        async def set_leverage(self, pid, leverage):
            calls.append(("leverage", pid, leverage))

        async def place_order(self, body):
            calls.append(("order", body["product_id"], body["size"]))
            return {"id": body["product_id"], "product_symbol": "x"}

    async def btc():
        return tickers

    async def gold(_symbol):
        return []

    async def max_leverage(symbol):
        return {"C-BTC-1": 200}.get(symbol)

    monkeypatch.setattr(portfolio_route.portfolio_services, "require_delta_client", lambda _account: Delta())
    monkeypatch.setattr(portfolio_route, "public_btc_option_tickers", btc)
    monkeypatch.setattr(portfolio_route, "public_option_tickers", gold)
    monkeypatch.setattr(portfolio_route, "public_max_leverage", max_leverage)
    monkeypatch.setattr(portfolio_route, "fire_action_email", lambda *_a, **_k: None)
    body = {"call_product_id": 1, "put_product_id": 2, "order_type": "market_order", "max_leverage": True, **overrides}
    try:
        asyncio.run(portfolio_route._place_straddle(LiveStraddleOrderRequest(**body), None))
    except HTTPException as exc:
        return exc.status_code, calls
    return 200, calls


TICKERS = [
    {"product_id": 1, "symbol": "C-BTC-1", "mark_price": "200", "contract_value": "0.001"},
    {"product_id": 2, "symbol": "P-BTC-1", "mark_price": "100", "contract_value": "0.001"},
]


@pytest.mark.parametrize(("sizing", "lots"), [
    ({"size": 250}, (250, 250)),
    ({"normalize_lots": True, "total_lots": 300}, (100, 200)),
])
def test_max_leverage_is_set_before_both_orders(monkeypatch, sizing, lots):
    status, calls = _run(monkeypatch, TICKERS, **sizing)
    assert status == 200
    # Delta could not say for the put, so its current setting is left alone.
    assert calls == [("leverage", 1, 200), ("order", 1, lots[0]), ("order", 2, lots[1])]


def test_missing_quote_sends_nothing(monkeypatch):
    assert _run(monkeypatch, TICKERS[:1], size=10) == (400, [])


def test_fixed_leverage_still_works(monkeypatch):
    _, calls = _run(monkeypatch, [], size=10, max_leverage=False, leverage=50)
    assert calls[:2] == [("leverage", 1, 50), ("leverage", 2, 50)]
