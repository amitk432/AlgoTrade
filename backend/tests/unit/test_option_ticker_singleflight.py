import asyncio

import pytest

from app.integrations.delta_exchange import client


@pytest.fixture(autouse=True)
def _clean_cache():
    client._TICKER_CACHE.clear()
    client._TICKER_INFLIGHT.clear()
    yield
    client._TICKER_CACHE.clear()
    client._TICKER_INFLIGHT.clear()


def test_concurrent_algos_share_one_chain_download(monkeypatch):
    calls = []

    async def fake_request(method, path, params=None, **_):
        calls.append(params["underlying_asset_symbols"])
        await asyncio.sleep(0.05)
        return {"result": [{"symbol": "C-BTC-1"}]}

    monkeypatch.setattr(client, "_request", fake_request)

    async def run():
        return await asyncio.gather(*(client.public_option_tickers("BTC") for _ in range(8)),
                                    client.public_option_tickers("XAUT"))

    results = asyncio.run(run())
    assert calls.count("BTC") == 1 and calls.count("XAUT") == 1
    assert all(r == [{"symbol": "C-BTC-1"}] for r in results)
    assert client._TICKER_INFLIGHT == {}


def test_failed_download_is_not_cached(monkeypatch):
    attempts = []

    async def flaky(method, path, params=None, **_):
        attempts.append(1)
        if len(attempts) == 1:
            raise RuntimeError("delta down")
        return {"result": [{"symbol": "ok"}]}

    monkeypatch.setattr(client, "_request", flaky)

    async def run():
        with pytest.raises(RuntimeError):
            await client.public_option_tickers("BTC")
        await asyncio.sleep(0)  # let the done-callback clear the in-flight slot
        return await client.public_option_tickers("BTC")

    assert asyncio.run(run()) == [{"symbol": "ok"}]
    assert len(attempts) == 2
