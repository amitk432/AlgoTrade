import asyncio

from app.integrations.delta_exchange import client as dc


def test_history_pages_cached_per_user(monkeypatch):
    dc._HISTORY_CACHE.clear()
    calls = []

    async def fake_request(method, path, *, auth=None, params=None, **_):
        calls.append((auth.key, path))
        return {"result": [{"id": 1}], "meta": {}}

    monkeypatch.setattr(dc, "_request", fake_request)
    a, b = dc.DeltaClient("k1", "s"), dc.DeltaClient("k2", "s")

    async def run():
        assert await a.all_order_history() == [{"id": 1}]
        await dc.DeltaClient("k1", "s").all_order_history()  # new client, same user → cached
        await b.all_order_history()  # other user → own fetch
        await a.all_wallet_transactions()

    asyncio.run(run())
    assert calls == [("k1", "/v2/orders/history"), ("k2", "/v2/orders/history"), ("k1", "/v2/wallet/transactions")]

    monkeypatch.setattr(dc, "_HISTORY_TTL_SECONDS", 0.0)
    asyncio.run(a.all_order_history())
    assert len(calls) == 4
