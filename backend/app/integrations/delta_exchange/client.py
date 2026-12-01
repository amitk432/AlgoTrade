from time import monotonic

import httpx
from fastapi import HTTPException

from app.integrations.delta_exchange.authentication import INDIA_API, IndiaApiAuth

_TICKER_CACHE: dict[str, tuple[float, object]] = {}
_TICKER_TTL_SECONDS = 1.0


def _extract_error(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        return response.text[:300] or f"Delta API error ({response.status_code})"
    err = payload.get("error")
    if isinstance(err, dict):
        code = str(err.get("code") or "")
        if code == "ip_not_whitelisted_for_api_key":
            context = err.get("context") or {}
            client_ip = context.get("client_ip") if isinstance(context, dict) else None
            if client_ip:
                return (
                    f"ip_not_whitelisted_for_api_key: Whitelist server IP {client_ip} "
                    "in Delta Exchange -> API Keys."
                )
            return "ip_not_whitelisted_for_api_key: Whitelist the server IP in Delta Exchange -> API Keys."
        return str(err.get("message") or code or payload)
    if err:
        return str(err)
    return str(payload.get("message") or f"Delta API error ({response.status_code})")


async def _request(
    method: str,
    path: str,
    *,
    auth: IndiaApiAuth | None = None,
    params: dict | None = None,
    json_body: dict | None = None,
):
    headers = {"User-Agent": "AlgoTrade-Delta-Platform/1.0"}
    if json_body is not None:
        headers["Content-Type"] = "application/json"
    try:
        async with httpx.AsyncClient(
            base_url=INDIA_API,
            auth=auth,
            headers=headers,
            timeout=15,
        ) as client:
            response = await client.request(
                method,
                path,
                params={k: v for k, v in (params or {}).items() if v is not None},
                json=json_body,
            )
    except httpx.HTTPError as error:
        raise HTTPException(502, "Could not reach Delta Exchange India.") from error
    if response.status_code in (401, 403):
        raise HTTPException(422, f"Delta rejected the API key: {_extract_error(response)}")
    if response.status_code >= 400:
        raise HTTPException(422, _extract_error(response))
    try:
        data = response.json()
    except ValueError as error:
        raise HTTPException(502, "Unexpected response from Delta Exchange India.") from error
    if not data.get("success", True):
        raise HTTPException(422, _extract_error(response))
    return data


async def public_btc_option_tickers(*, force: bool = False) -> list[dict]:
    now = monotonic()
    cached = _TICKER_CACHE.get("btc_options")
    if not force and cached and now - cached[0] < _TICKER_TTL_SECONDS:
        return cached[1]  # type: ignore[return-value]
    data = await _request(
        "GET",
        "/v2/tickers",
        params={
            "contract_types": "call_options,put_options",
            "underlying_asset_symbols": "BTC",
        },
    )
    rows = data.get("result") or []
    _TICKER_CACHE["btc_options"] = (now, rows)
    return rows


async def public_btc_spot() -> float | None:
    now = monotonic()
    cached = _TICKER_CACHE.get("btc_spot")
    if cached and now - cached[0] < _TICKER_TTL_SECONDS:
        return cached[1]  # type: ignore[return-value]
    try:
        data = await _request("GET", "/v2/tickers/BTCUSD")
        res = data.get("result") or {}
        raw = res.get("spot_price") or res.get("mark_price") or res.get("close")
        val = float(raw) if raw is not None else None
        _TICKER_CACHE["btc_spot"] = (now, val)
        return val
    except HTTPException:
        return None


async def public_xaut_spot() -> float | None:
    now = monotonic()
    cached = _TICKER_CACHE.get("xaut_spot")
    if cached and now - cached[0] < _TICKER_TTL_SECONDS:
        return cached[1]  # type: ignore[return-value]
    try:
        data = await _request("GET", "/v2/tickers/XAUTUSD")
        res = data.get("result") or {}
        raw = res.get("spot_price") or res.get("mark_price") or res.get("close")
        val = float(raw) if raw is not None else None
        _TICKER_CACHE["xaut_spot"] = (now, val)
        return val
    except HTTPException:
        return None


class DeltaClient:
    def __init__(self, api_key: str, api_secret: str):
        self.auth = IndiaApiAuth(api_key, api_secret)

    async def wallet_balances(self) -> list[dict]:
        data = await _request("GET", "/v2/wallet/balances", auth=self.auth)
        return data.get("result") or []

    async def margined_positions(self) -> list[dict]:
        data = await _request("GET", "/v2/positions/margined", auth=self.auth)
        return data.get("result") or []

    async def open_orders(self, *, page_size: int = 100) -> list[dict]:
        data = await _request(
            "GET",
            "/v2/orders",
            auth=self.auth,
            params={"states": "open,pending", "page_size": page_size},
        )
        return data.get("result") or []

    async def order_history(self, *, page_size: int = 50, after: str | None = None) -> dict:
        return await _request(
            "GET",
            "/v2/orders/history",
            auth=self.auth,
            params={"page_size": min(page_size, 50), "after": after},
        )

    async def fills(
        self,
        *,
        page_size: int = 50,
        after: str | None = None,
        contract_types: str | None = None,
        start_time_us: int | None = None,
        end_time_us: int | None = None,
    ) -> dict:
        return await _request(
            "GET",
            "/v2/fills",
            auth=self.auth,
            params={
                "page_size": min(page_size, 50),
                "after": after,
                "contract_types": contract_types,
                "start_time": start_time_us,
                "end_time": end_time_us,
            },
        )

    async def all_recent_fills(self, *, max_pages: int = 6, start_time_us: int | None = None, end_time_us: int | None = None) -> list[dict]:
        rows: list[dict] = []
        cursor: str | None = None
        for _ in range(max_pages):
            resp = await self.fills(
                page_size=50,
                after=cursor,
                start_time_us=start_time_us,
                end_time_us=end_time_us,
            )
            batch = resp.get("result") or []
            rows.extend(batch)
            cursor = (resp.get("meta") or {}).get("after")
            if not cursor or len(batch) < 50:
                break
        return rows

    async def all_order_history(self, *, max_pages: int = 15) -> list[dict]:
        rows: list[dict] = []
        cursor: str | None = None
        for _ in range(max_pages):
            resp = await self.order_history(page_size=50, after=cursor)
            batch = resp.get("result") or []
            rows.extend(batch)
            cursor = (resp.get("meta") or {}).get("after")
            if not cursor or len(batch) < 50:
                break
        return rows

    async def wallet_transactions(self, *, page_size: int = 50, after: str | None = None) -> dict:
        return await _request(
            "GET",
            "/v2/wallet/transactions",
            auth=self.auth,
            params={"page_size": min(page_size, 50), "after": after},
        )

    async def all_wallet_transactions(self, *, max_pages: int = 20) -> list[dict]:
        rows: list[dict] = []
        cursor: str | None = None
        for _ in range(max_pages):
            resp = await self.wallet_transactions(page_size=50, after=cursor)
            batch = resp.get("result") or []
            rows.extend(batch)
            cursor = (resp.get("meta") or {}).get("after")
            if not cursor or len(batch) < 50:
                break
        return rows

    async def place_order(self, payload: dict) -> dict:
        data = await _request("POST", "/v2/orders", auth=self.auth, json_body=payload)
        return data.get("result") or data

    async def set_leverage(self, product_id: int, leverage: int) -> dict | None:
        """Set order leverage for a product (best-effort; Portfolio Margin accounts may ignore)."""
        try:
            data = await _request(
                "POST",
                f"/v2/products/{int(product_id)}/orders/leverage",
                auth=self.auth,
                json_body={"leverage": str(int(leverage))},
            )
            return data.get("result") or data
        except (httpx.HTTPError, HTTPException, ValueError, TypeError):
            return None

    async def edit_order(self, payload: dict) -> dict:
        data = await _request("PUT", "/v2/orders", auth=self.auth, json_body=payload)
        return data.get("result") or data

    async def cancel_order(self, order_id: int, product_id: int) -> dict:
        data = await _request(
            "DELETE",
            "/v2/orders",
            auth=self.auth,
            json_body={"id": order_id, "product_id": product_id},
        )
        return data.get("result") or data
