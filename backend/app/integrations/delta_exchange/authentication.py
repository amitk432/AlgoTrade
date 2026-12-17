import hashlib
import hmac
from time import time

import httpx
from fastapi import HTTPException

from app.core.config import settings

INDIA_API = settings.delta_url.rstrip("/")


def signature(secret, method, timestamp, path, query="", body=""):
    message = method.upper() + str(timestamp) + path + query + body
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


class IndiaApiAuth(httpx.Auth):
    def __init__(self, key, secret):
        self.key = key
        self.secret = secret

    def auth_flow(self, request):
        if str(request.url.copy_with(path="/", query=None)).rstrip("/") != INDIA_API:
            raise ValueError(
                "Delta API credentials require the official India API host."
            )
        timestamp = str(int(time()))
        body = request.content.decode("utf-8") if request.content else ""
        request.headers.update(
            {
                "api-key": self.key,
                "signature": signature(
                    self.secret,
                    request.method,
                    timestamp,
                    request.url.raw_path.decode("ascii"),
                    body=body,
                ),
                "timestamp": timestamp,
            }
        )
        yield request


async def verify_delta_credentials(key: str, secret: str) -> tuple[str, str]:
    key = key.strip()
    secret = secret.strip()
    if not all(
        value and len(value) <= 512 and value.isascii() and value.isalnum()
        for value in (key, secret)
    ):
        raise HTTPException(422, "Enter a valid Delta India API key and secret.")
    try:
        async with httpx.AsyncClient(
            base_url=INDIA_API,
            auth=IndiaApiAuth(key, secret),
            headers={"User-Agent": "AlgoTrade-Delta-data/1.0"},
            timeout=10,
        ) as client:
            response = await client.get("/v2/wallet/balances")
        if response.status_code in (400, 401, 403):
            raise HTTPException(
                422,
                "Delta rejected the key. Check read/trading permissions and any IP restrictions.",
            )
        response.raise_for_status()
        if not response.json().get("success"):
            raise HTTPException(422, "Delta could not verify the API key.")
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(
            502, "Could not reach Delta India to verify the key."
        ) from error
    return key, secret
