import httpx
import pytest
from app.integrations.delta_exchange import client as exchange
from app.services.trading_permissions import TradingBlocked
from fastapi import HTTPException
from mocks.exchange_ledger import ExchangeLedger, Fill


@pytest.mark.trading_safety
@pytest.mark.integration
@pytest.mark.case("TC-EXEC-LEDGER-001", "FR-5.3", "P0")
async def test_confirmed_partial_fill_and_reduce_only_reconciliation(monkeypatch):
    ledger = ExchangeLedger({7001: 19}, [
        Fill("qa-entry", 2001, "sell", 100, 40, response_lost=True),
        Fill("qa-unwind", 2001, "buy", 40, 40, reduce_only=True),
    ])
    mode = "live"

    async def current_mode():
        return mode

    async with httpx.AsyncClient(
        base_url=exchange.INDIA_API, transport=httpx.MockTransport(ledger.handle), trust_env=False,
    ) as transport:
        monkeypatch.setattr(exchange, "_shared_client", transport)
        client = exchange.DeltaClient("synthetic-key", "synthetic-secret", permission=current_mode)
        entry = {"product_id": 2001, "side": "sell", "size": 100, "reduce_only": False, "client_order_id": "qa-entry"}
        with pytest.raises(HTTPException) as timed_out:
            await client.place_order(entry)
        assert timed_out.value.status_code == 502
        fill = await client.order_by_client_id("qa-entry")
        assert fill["size"] - fill["unfilled_size"] == 40
        mode = "close_only"
        with pytest.raises(TradingBlocked):
            await client.place_order(entry)
        close = {"product_id": 2001, "side": "buy", "size": 40, "reduce_only": True, "client_order_id": "qa-unwind"}
        assert (await client.place_order(close))["unfilled_size"] == 0
        assert await client.margined_positions() == [{"product_id": 7001, "size": 19}]
    ledger.verify()
