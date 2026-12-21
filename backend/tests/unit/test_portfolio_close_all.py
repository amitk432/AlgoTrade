"""Bulk exits act only on the confirmed current position snapshot."""
import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.routes import portfolio_route
from app.schemas.portfolio_schemas import CloseAllPositionsRequest


class FakeDb:
    async def scalars(self, _query):
        return SimpleNamespace(all=list)

    async def flush(self):
        pass


@pytest.mark.parametrize("mode,expected_status", [("close_only", None), ("live", None), ("read_only", 403)])
def test_close_all_reduce_only(monkeypatch, mode, expected_status):
    orders = []

    async def permission():
        return mode

    class Client:
        async def margined_positions(self):
            return [
                {"product_id": 1, "product_symbol": "C-BTC-1", "size": -100},
                {"product_id": 2, "product_symbol": "P-BTC-1", "size": 200},
            ]

        async def place_order(self, payload):
            orders.append(payload)
            return {"id": len(orders)}

    monkeypatch.setattr(portfolio_route, "permission_for", lambda _: permission)
    monkeypatch.setattr(portfolio_route.portfolio_services, "require_delta_client", lambda _: Client())
    payload = CloseAllPositionsRequest(positions=[
        {"product_id": 1, "size": -100}, {"product_id": 2, "size": 200},
    ])
    if expected_status:
        with pytest.raises(HTTPException) as exc:
            asyncio.run(portfolio_route.close_all_positions(payload, None, FakeDb()))
        assert exc.value.status_code == expected_status
        assert orders == []
    else:
        result = asyncio.run(portfolio_route.close_all_positions(payload, None, FakeDb()))
        assert result == {"requested": 2, "submitted": 2, "failed_symbols": []}
        assert [(o["product_id"], o["side"], o["size"], o["reduce_only"]) for o in orders] == [
            (1, "buy", 100, True), (2, "sell", 200, True),
        ]


def test_close_all_rejects_changed_snapshot(monkeypatch):
    async def permission():
        return "live"

    class Client:
        async def margined_positions(self):
            return [{"product_id": 1, "product_symbol": "C-BTC-1", "size": -200}]

        async def place_order(self, payload):
            pytest.fail("Changed positions must not be closed without confirmation")

    monkeypatch.setattr(portfolio_route, "permission_for", lambda _: permission)
    monkeypatch.setattr(portfolio_route.portfolio_services, "require_delta_client", lambda _: Client())
    payload = CloseAllPositionsRequest(positions=[{"product_id": 1, "size": -100}])
    with pytest.raises(HTTPException) as exc:
        asyncio.run(portfolio_route.close_all_positions(payload, None, FakeDb()))
    assert exc.value.status_code == 409
