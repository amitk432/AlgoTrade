import httpx
from fastapi import HTTPException


async def fetch(path, *, base_url=None, **params):
    if base_url is None:
        from app.core.config import settings

        base_url = settings.delta_url
    try:
        async with httpx.AsyncClient(base_url=base_url, timeout=10) as client:
            response = await client.get("/v2/" + path, params=params)
            response.raise_for_status()
            return response.json()["result"]
    except (httpx.HTTPError, ValueError, KeyError) as error:
        raise HTTPException(502, "Delta market data unavailable") from error
