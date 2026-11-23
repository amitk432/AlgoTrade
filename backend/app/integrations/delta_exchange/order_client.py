import httpx

from app.integrations.delta_exchange.authentication import signature
from app.utils.datetime_utils import timestamp


async def list_open_orders(base_url, api_key, secret):
    path = "/v2/orders"
    now = str(timestamp())
    headers = {
        "api-key": api_key,
        "timestamp": now,
        "signature": signature(secret, "GET", now, path),
    }
    async with httpx.AsyncClient(base_url=base_url) as client:
        response = await client.get(path, headers=headers)
        response.raise_for_status()
        return response.json()["result"]
