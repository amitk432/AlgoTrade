import asyncio
import logging
import os
from time import monotonic
from urllib.parse import quote

import httpx
from fastapi import HTTPException

from app.core.config import settings
from app.integrations.delta_exchange.authentication import INDIA_API, IndiaApiAuth
from app.integrations.delta_exchange.ws_feed import market_feed
from app.services.trading_permissions import (
    CLOSE_ONLY,
    READ_ONLY,
    PermissionLoader,
    TradingBlocked,
    allowed,
)

# httpx logs every request at INFO: ~250 lines/min across workers on a CPU-starved box. Errors still log.
logging.getLogger("httpx").setLevel(logging.WARNING)

_TICKER_CACHE: dict[str, tuple[float, object]] = {}
_TICKER_TTL_SECONDS = max(0.25, float(os.getenv("DELTA_TICKER_TTL_SEC", "1.0")))
# One in-flight chain download per asset: algos ticking together share it instead of each downloading ~800 contracts.
_TICKER_INFLIGHT: dict[str, asyncio.Task] = {}

# Delta: 20,000 units per fixed 5-min window; authenticated calls counted per user, public calls per IP.
DELTA_QUOTA_UNITS_PER_SEC = 20000 / 300
# Public (per-IP) budget this process may spend on order books; shared IP with API/workers, so half.
_PUBLIC_BOOK_UNITS_PER_SEC = DELTA_QUOTA_UNITS_PER_SEC * 0.5
_BOOK_COST = 3
_BOOK_TTL_SECONDS = 0.2
_BOOK_MAX_AGE_SECONDS = 2.0  # older than this is not used for stop decisions at all
_BOOK_CACHE: dict[str, tuple[float, dict]] = {}
_BOOK_INFLIGHT: dict[str, asyncio.Task] = {}
_public_tokens = [_PUBLIC_BOOK_UNITS_PER_SEC, monotonic()]
# Paginated history (orders/fills/txns, 10 units a page) is polled by several pages; one fetch per user per minute.
_HISTORY_TTL_SECONDS = 60.0
_HISTORY_CACHE: dict[tuple, tuple[float, list[dict]]] = {}

# Stop checks for live trades: 3 units per call, so 250ms spends about 18% of a user's quota however many algos run.
_POSITIONS_TTL_SECONDS = 0.25
_POSITIONS_MAX_STALE_SECONDS = 5.0
_POSITIONS_CACHE: dict[str, tuple[float, list[dict]]] = {}
_POSITIONS_INFLIGHT: dict[str, asyncio.Task] = {}
_POSITIONS_PAUSED_UNTIL: dict[str, float] = {}

# Opt-in keep-alive client for long-running loops (one event loop); per-call clients elsewhere.
_shared_client: httpx.AsyncClient | None = None


class RateLimited(HTTPException):
    """Delta returned 429; reset_seconds comes from X-RATE-LIMIT-RESET (ms)."""

    def __init__(self, reset_seconds: float):
        super().__init__(429, f"Delta rate limit hit; resets in {reset_seconds:.1f}s")
        self.reset_seconds = reset_seconds


def use_shared_http_client() -> None:
    global _shared_client
    _shared_client = httpx.AsyncClient(
        base_url=INDIA_API,
        timeout=httpx.Timeout(10.0, connect=3.0),
        limits=httpx.Limits(max_connections=32, max_keepalive_connections=16, keepalive_expiry=60.0),
    )


async def close_shared_http_client() -> None:
    global _shared_client
    client = _shared_client
    _shared_client = None
    if client is not None:
        await client.aclose()


def _spend_public(units: float) -> bool:
    tokens, last = _public_tokens
    now = monotonic()
    tokens = min(_PUBLIC_BOOK_UNITS_PER_SEC, tokens + (now - last) * _PUBLIC_BOOK_UNITS_PER_SEC)
    ok = tokens >= units
    _public_tokens[:] = [tokens - units if ok else tokens, now]
    return ok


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
    clean_params = {k: v for k, v in (params or {}).items() if v is not None}
    try:
        if _shared_client is not None:
            response = await _shared_client.request(
                method, path, params=clean_params, json=json_body, headers=headers, auth=auth
            )
        else:
            async with httpx.AsyncClient(
                base_url=INDIA_API,
                auth=auth,
                headers=headers,
                timeout=15,
            ) as client:
                response = await client.request(method, path, params=clean_params, json=json_body)
    except httpx.HTTPError as error:
        raise HTTPException(502, "Could not reach Delta Exchange India.") from error
    if response.status_code == 429:
        reset_ms = float(response.headers.get("X-RATE-LIMIT-RESET") or 1000)
        raise RateLimited(max(0.5, reset_ms / 1000.0))
    if response.status_code in (401, 403):
        raise HTTPException(422, f"Delta rejected the API key: {_extract_error(response)}")
    if response.status_code >= 500:
        # Not a refusal: an order may still have been accepted, so callers must treat the outcome as unknown.
        raise HTTPException(502, f"Delta Exchange is having trouble ({response.status_code}): {_extract_error(response)}")
    if response.status_code >= 400:
        raise HTTPException(422, _extract_error(response))
    try:
        data = response.json()
    except ValueError as error:
        raise HTTPException(502, "Unexpected response from Delta Exchange India.") from error
    if not data.get("success", True):
        raise HTTPException(422, _extract_error(response))
    return data


async def public_option_tickers(asset: str = "BTC", *, force: bool = False) -> list[dict]:
    """Fetch all live call & put option tickers for an underlying asset (`BTC` or `XAUT`) from Delta Exchange."""
    clean_asset = asset.strip().upper() or "BTC"
    cache_key = f"options:{clean_asset}"
    now = monotonic()
    cached = _TICKER_CACHE.get(cache_key)
    if not force and cached and now - cached[0] < _TICKER_TTL_SECONDS:
        return market_feed().overlay_tickers(cached[1])  # type: ignore[arg-type,return-value]
    task = _TICKER_INFLIGHT.get(cache_key)
    if task is None:
        task = asyncio.ensure_future(_request(
            "GET",
            "/v2/tickers",
            params={
                "contract_types": "call_options,put_options",
                "underlying_asset_symbols": clean_asset,
            },
        ))
        _TICKER_INFLIGHT[cache_key] = task
        task.add_done_callback(lambda _t, k=cache_key: _TICKER_INFLIGHT.pop(k, None))
    # shield: one caller timing out must not cancel the download the others are waiting on.
    data = await asyncio.shield(task)
    rows = data.get("result") or []
    _TICKER_CACHE[cache_key] = (monotonic(), rows)
    return market_feed().overlay_tickers(rows)


def streamed_leg_tickers(asset: str, symbols: tuple[str, ...]) -> list[dict] | None:
    """Tickers for an open trade's legs straight from the WebSocket, or None when REST is needed.

    Skips the ~850 KB option-chain download on every stop check. Static fields (contract value, product id)
    come from the last downloaded chain, so the first check of a new symbol still uses REST.
    """
    if not symbols or not market_feed().has_live_legs(symbols):
        return None
    cached = _TICKER_CACHE.get(f"options:{asset.strip().upper()}")
    static = {row.get("symbol"): row for row in cached[1]} if cached else {}  # type: ignore[attr-defined]
    if any(symbol not in static for symbol in symbols):
        return None
    return market_feed().overlay_tickers([static[s] for s in symbols], max_age=10.0)


async def public_settlement_price(symbol: str) -> float | None:
    """Payoff per unit at which an expired option settled; None until Delta publishes it."""
    data = await _request("GET", f"/v2/products/{symbol}")
    raw = (data.get("result") or {}).get("settlement_price")
    return float(raw) if raw not in (None, "") else None


async def public_btc_option_tickers(*, force: bool = False) -> list[dict]:
    return await public_option_tickers("BTC", force=force)


async def public_xaut_option_tickers(*, force: bool = False) -> list[dict]:
    return await public_option_tickers("XAUT", force=force)


async def public_history_candles(
    symbol: str,
    resolution: str,
    start_ts: int,
    end_ts: int,
) -> list[dict]:
    """Fetch OHLCV/mark history candles from Delta Exchange `/v2/history/candles`."""
    try:
        data = await _request(
            "GET",
            "/v2/history/candles",
            params={
                "resolution": resolution,
                "symbol": symbol,
                "start": int(start_ts),
                "end": int(end_ts),
            },
        )
        return data.get("result") or []
    except HTTPException:
        return []


async def public_spot_history_move_pct(spot_symbol: str, *, lookback_minutes: int = 120) -> float | None:
    """Compute (high-low)/avg % move over recent 5m candles from Delta Exchange."""
    import time as _time

    now = int(_time.time())
    start = now - lookback_minutes * 60
    cache_key = f"spot_move:{spot_symbol}:{lookback_minutes}"
    cached = _TICKER_CACHE.get(cache_key)
    mono_now = monotonic()
    if cached and mono_now - cached[0] < 15.0:
        return cached[1]  # type: ignore[return-value]
    bars = await public_history_candles(spot_symbol, "5m", start, now)
    closes = [float(b["close"]) for b in bars if b.get("close") is not None and float(b["close"]) > 0]
    if len(closes) < 2:
        return None
    avg = sum(closes) / len(closes)
    pct = round(((max(closes) - min(closes)) / avg) * 100.0, 3) if avg > 0 else 0.0
    _TICKER_CACHE[cache_key] = (mono_now, pct)
    return pct


_TICK_SIZES: dict[str, float] = {}


async def public_tick_size(symbol: str) -> float:
    """Price tick of a product (limit prices must be multiples of it); cached, it never changes for a symbol."""
    if symbol not in _TICK_SIZES:
        data = await _request("GET", f"/v2/products/{symbol}")
        tick = float((data.get("result") or {}).get("tick_size") or 0)
        if tick <= 0:
            raise HTTPException(502, f"Delta returned no tick size for {symbol}.")
        _TICK_SIZES[symbol] = tick
    return _TICK_SIZES[symbol]


_MAX_LEVERAGE: dict[str, tuple[float, int]] = {}
_MAX_LEVERAGE_TTL_SECONDS = 600.0  # Delta lowers initial margin as expiry nears (BTC 0DTE/1DTE: 1% -> 0.5%)


async def public_max_leverage(symbol: str) -> int | None:
    """Highest order leverage Delta allows for a product right now (100 / initial margin %), or None if unknown."""
    now = monotonic()
    cached = _MAX_LEVERAGE.get(symbol)
    if cached and now - cached[0] < _MAX_LEVERAGE_TTL_SECONDS:
        return cached[1]
    try:
        data = await _request("GET", f"/v2/products/{symbol}")
        im = float((data.get("result") or {}).get("initial_margin") or 0)
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        return cached[1] if cached else None
    if im <= 0:
        return None
    lev = int(100 / im + 1e-9)
    _MAX_LEVERAGE[symbol] = (now, lev)
    return lev


async def public_l2_orderbook(symbol: str) -> dict | None:
    """Live L2 order book: prefers zero-quota WS stream when fresh, else cached REST (/v2/l2orderbook)."""
    ws_book = market_feed().fresh_l2_orderbook(symbol, max_age=2.0)
    if ws_book is not None:
        return ws_book
    now = monotonic()
    cached = _BOOK_CACHE.get(symbol)
    if cached and now - cached[0] < _BOOK_TTL_SECONDS:
        return cached[1]
    # Share only public reads. One cancelled caller must not cancel a protection check.
    task = _BOOK_INFLIGHT.get(symbol)
    if task is None:
        task = asyncio.create_task(_fetch_book(symbol))
        _BOOK_INFLIGHT[symbol] = task

        def finished(done):
            if _BOOK_INFLIGHT.get(symbol) is done:
                _BOOK_INFLIGHT.pop(symbol, None)
            if not done.cancelled():
                done.exception()

        task.add_done_callback(finished)
    return await asyncio.shield(task)


async def _fetch_book(symbol: str) -> dict | None:
    now = monotonic()
    cached = _BOOK_CACHE.get(symbol)
    if not _spend_public(_BOOK_COST):
        # Out of per-IP budget: reuse only a recent book; otherwise None -> caller falls back to quoted P&L.
        return cached[1] if cached and now - cached[0] <= _BOOK_MAX_AGE_SECONDS else None
    data = await _request("GET", f"/v2/l2orderbook/{symbol}", params={"depth": 50})
    book = data.get("result") or None
    if book:
        if len(_BOOK_CACHE) >= 64:
            for key, (stamp, _) in list(_BOOK_CACHE.items()):
                if now - stamp > _BOOK_MAX_AGE_SECONDS:
                    del _BOOK_CACHE[key]
        _BOOK_CACHE[symbol] = (now, book)
    return book


async def public_btc_spot() -> float | None:
    ws_val = market_feed().fresh_spot("BTCUSD", max_age=3.0)
    if ws_val is not None:
        return ws_val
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
    ws_val = market_feed().fresh_spot("XAUTUSD", max_age=3.0)
    if ws_val is not None:
        return ws_val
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
    def __init__(self, api_key: str, api_secret: str, *, permission: PermissionLoader | None = None):
        self.auth = IndiaApiAuth(api_key, api_secret)
        # No loader = no mutations. Every construction site must say whose permission governs it.
        self._permission = permission

    async def _authorize(self, action: str, *, reduce_only: bool = False, protective: bool = False) -> None:
        if settings.app_mode == "backtesting":
            raise TradingBlocked(READ_ONLY, action)
        try:
            mode = await self._permission() if self._permission is not None else READ_ONLY
        except Exception:
            if action == "place_order" and reduce_only and self._permission is not None:
                return  # DB unreachable: never block a protective exit because the permission row can't be read
            raise
        if not allowed(mode, action, reduce_only=reduce_only, protective=protective):
            raise TradingBlocked(mode, action)

    async def wallet_balances(self) -> list[dict]:
        data = await _request("GET", "/v2/wallet/balances", auth=self.auth)
        return data.get("result") or []

    async def margined_positions(self) -> list[dict]:
        data = await _request("GET", "/v2/positions/margined", auth=self.auth)
        return data.get("result") or []

    async def monitored_positions(self) -> list[dict]:
        """Positions for stop checks: algos on one account share a request, at most one per 250ms.

        Rides out a failed poll on the last snapshot for up to 5s. Exits are reduce-only, so a slightly old
        snapshot cannot open exposure. Anything verifying a fill must call `margined_positions` instead.
        """
        key = self.auth.key
        now = monotonic()
        cached = _POSITIONS_CACHE.get(key)
        if cached and now - cached[0] < _POSITIONS_TTL_SECONDS:
            return cached[1]
        try:
            if now < _POSITIONS_PAUSED_UNTIL.get(key, 0.0):
                raise RateLimited(_POSITIONS_PAUSED_UNTIL[key] - now)
            task = _POSITIONS_INFLIGHT.get(key)
            if task is None:
                task = asyncio.ensure_future(self.margined_positions())
                _POSITIONS_INFLIGHT[key] = task
                task.add_done_callback(lambda _t: _POSITIONS_INFLIGHT.pop(key, None))
            rows = await asyncio.shield(task)
        except (httpx.HTTPError, HTTPException) as exc:
            if isinstance(exc, RateLimited):
                _POSITIONS_PAUSED_UNTIL[key] = now + exc.reset_seconds
            if cached and now - cached[0] <= _POSITIONS_MAX_STALE_SECONDS:
                return cached[1]
            raise
        _POSITIONS_CACHE[key] = (now, rows)
        return rows

    async def order_by_id(self, order_id: int | str) -> dict:
        data = await _request("GET", f"/v2/orders/{quote(str(order_id), safe='')}", auth=self.auth)
        return data.get("result") or {}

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

    async def _paginate(self, cache_key: tuple, fetch_page, max_pages: int, max_age: float | None = None) -> list[dict]:
        key = (self.auth.key, *cache_key, max_pages)
        hit = _HISTORY_CACHE.get(key)
        if hit and monotonic() - hit[0] < (_HISTORY_TTL_SECONDS if max_age is None else max_age):
            return hit[1]
        rows: list[dict] = []
        cursor: str | None = None
        for _ in range(max_pages):
            resp = await fetch_page(cursor)
            batch = resp.get("result") or []
            rows.extend(batch)
            cursor = (resp.get("meta") or {}).get("after")
            if not cursor or len(batch) < 50:
                break
        now = monotonic()
        for old_key, (stamp, _) in list(_HISTORY_CACHE.items()):
            if now - stamp >= _HISTORY_TTL_SECONDS:
                del _HISTORY_CACHE[old_key]
        _HISTORY_CACHE.pop(key, None)
        # Multiple account/date combinations can each return thousands of fills.
        retained = sum(len(items) for _, items in _HISTORY_CACHE.values())
        if len(rows) <= 5000:
            while len(_HISTORY_CACHE) >= 64 or retained + len(rows) > 5000:
                _, evicted = _HISTORY_CACHE.pop(next(iter(_HISTORY_CACHE)))
                retained -= len(evicted)
            _HISTORY_CACHE[key] = (now, rows)
        return rows

    async def all_recent_fills(
        self, *, max_pages: int = 6, start_time_us: int | None = None, end_time_us: int | None = None,
        max_age: float | None = None,
    ) -> list[dict]:
        return await self._paginate(
            ("fills", start_time_us, end_time_us),
            lambda after: self.fills(page_size=50, after=after, start_time_us=start_time_us, end_time_us=end_time_us),
            max_pages,
            max_age,
        )

    async def all_order_history(self, *, max_pages: int = 15) -> list[dict]:
        return await self._paginate(("orders",), lambda after: self.order_history(page_size=50, after=after), max_pages)

    async def wallet_transactions(self, *, page_size: int = 50, after: str | None = None) -> dict:
        return await _request(
            "GET",
            "/v2/wallet/transactions",
            auth=self.auth,
            params={"page_size": min(page_size, 50), "after": after},
        )

    async def all_wallet_transactions(self, *, max_pages: int = 20) -> list[dict]:
        return await self._paginate(("txns",), lambda after: self.wallet_transactions(page_size=50, after=after), max_pages)

    async def place_order(self, payload: dict) -> dict:
        await self._authorize("place_order", reduce_only=payload.get("reduce_only") is True)
        data = await _request("POST", "/v2/orders", auth=self.auth, json_body=payload)
        return data.get("result") or data

    async def order_by_client_id(self, order_id: str) -> dict:
        path = f"/v2/orders/client_order_id/{quote(order_id, safe='')}"
        data = await _request("GET", path, auth=self.auth)
        return data.get("result") or {}

    async def set_leverage(self, product_id: int, leverage: int) -> dict | None:
        """Set order leverage for a product (best-effort; Portfolio Margin accounts may ignore)."""
        await self._authorize("set_leverage")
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
        await self._authorize("edit_order")
        data = await _request("PUT", "/v2/orders", auth=self.auth, json_body=payload)
        return data.get("result") or data

    async def cancel_order(self, order_id: int, product_id: int) -> dict:
        mode = await self._permission() if self._permission is not None else READ_ONLY
        protective = True  # unknown order: assume it guards a position
        if mode == CLOSE_ONLY:
            target = next((o for o in await self.open_orders() if str(o.get("id")) == str(order_id)), None)
            if target is not None:
                protective = bool(target.get("reduce_only")) or bool(target.get("stop_order_type"))
        if not allowed(mode, "cancel_order", protective=protective):
            raise TradingBlocked(mode, "cancel_order")
        data = await _request(
            "DELETE",
            "/v2/orders",
            auth=self.auth,
            json_body={"id": order_id, "product_id": product_id},
        )
        return data.get("result") or data
