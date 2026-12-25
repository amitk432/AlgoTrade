"""Real-time Delta Exchange India WebSocket market feed (`ob_l2`, `ticker` and `spot_price`).

Served by wss://public-socket.india.delta.exchange. The old endpoint and its `l2_orderbook` channel were
retired on 31 Oct 2026. `ob_l2` pushes full books about every 250ms; `ticker` (mark, greeks) every 2-5s.

Runs as a lightweight background task inside long-lived worker loops (`algo_loop`, `protection_loop`)
to eliminate 1s REST polling lag and 3-unit `/v2/l2orderbook` quota pressure on active positions/cycles.
Safe no-op during unit tests or when `enable_ws_market_feed()` has not been called.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
from collections.abc import Iterable
from time import monotonic
from typing import Any

import websockets

from app.core.config import settings

logger = logging.getLogger(__name__)

_SPOT_SYMBOLS = ("BTCUSD", "XAUTUSD")
_SPOT_INDEX = {".DEXBTUSD": "BTCUSD", ".DEXAUTUSD": "XAUTUSD"}
_SYMBOL_TTL_SEC = 180.0
_RECONNECT_BACKOFF_SEC = (1.0, 2.0, 5.0, 10.0, 15.0)
_DEFAULT_MAX_AGE_SEC = 3.0
_LEG_TICKER_MAX_AGE_SEC = 10.0  # marks arrive every 2-5s; quotes come from the ~250ms book instead
_LEG_BOOK_MAX_AGE_SEC = 2.0


def _ws_env_allowed() -> bool:
    raw = os.getenv("WS_MARKET_FEED", "true").strip().lower()
    return raw not in {"0", "false", "no", "off"}


def _normalize_levels(raw_levels: Any) -> list[dict[str, Any]]:
    """Normalize WS `l2_orderbook` levels so both `price` and `limit_price` callers work identically."""
    out: list[dict[str, Any]] = []
    if not isinstance(raw_levels, list):
        return out
    for lvl in raw_levels:
        if isinstance(lvl, (list, tuple)) and len(lvl) >= 2:  # ob_l2: [price, size]
            out.append({"price": str(lvl[0]), "size": lvl[1]})
            continue
        if not isinstance(lvl, dict):
            continue
        px = lvl.get("price") if lvl.get("price") is not None else lvl.get("limit_price")
        sz = lvl.get("size")
        if px is None or sz is None:
            continue
        out.append({"price": str(px), "size": sz})
    return out


def _legacy_shape(msg: dict[str, Any]) -> dict[str, Any]:
    """Expand the compact public-socket messages (`sy`, `d`, `a`/`b`, ...) into the field names used here."""
    kind = msg.get("type")
    if kind == "ob_l2":
        return {"type": "l2_orderbook", "symbol": msg.get("sy"), "buy": msg.get("b"), "sell": msg.get("a"),
                "last_updated_at": msg.get("lts")}
    if kind == "spot_price":
        symbol = str(msg.get("sy") or msg.get("symbol") or "")
        return {"type": "spot_price", "symbol": _SPOT_INDEX.get(symbol, ""), "price": msg.get("p", msg.get("price"))}
    if kind == "ticker":
        rows = msg.get("d")
        row = rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else {}
        quotes = row.get("q") if isinstance(row.get("q"), list) else []
        greeks = row.get("g") if isinstance(row.get("g"), list) else []
        return {
            "type": "v2/ticker", "symbol": msg.get("sy") or row.get("s"), "product_id": row.get("i"),
            "mark_price": row.get("m"), "spot_price": msg.get("sp"),
            "quotes": dict(zip(("best_ask", "ask_size", "best_bid", "bid_size"), quotes, strict=False)),
            "greeks": dict(zip(("delta", "gamma", "rho", "theta", "vega"), greeks, strict=False)) or None,
        }
    return msg


def _best(levels: list[dict[str, Any]], *, highest: bool) -> str | None:
    prices = [lvl["price"] for lvl in levels if float(lvl["price"]) > 0 and float(lvl["size"]) > 0]
    return (max if highest else min)(prices, key=float) if prices else None


class DeltaMarketFeed:
    """In-memory real-time quote and L2 book cache populated via Delta WebSockets."""

    def __init__(self) -> None:
        self.enabled: bool = False
        self._task: asyncio.Task[None] | None = None
        self._tickers: dict[str, tuple[float, dict[str, Any]]] = {}
        self._books: dict[str, tuple[float, dict[str, Any]]] = {}
        self._spots: dict[str, tuple[float, float]] = {}
        self._wanted_at: dict[str, float] = {}
        self._subscribed: set[str] = set()
        self._resub_event: asyncio.Event | None = None
        self._market_event: asyncio.Event | None = None
        self._ws: Any = None

    def start(self) -> None:
        if not _ws_env_allowed() or not (settings.delta_ws_url or "").strip():
            return
        self.enabled = True
        self._ensure_task()

    async def stop(self) -> None:
        self.enabled = False
        task = self._task
        self._task = None
        ws = self._ws
        self._ws = None
        if ws is not None:
            try:
                await ws.close()
            except (OSError, websockets.WebSocketException) as exc:
                logger.debug("Ignoring WS close error during shutdown: %s", exc)
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        self.clear()

    def clear(self) -> None:
        self._tickers.clear()
        self._books.clear()
        self._spots.clear()
        self._wanted_at.clear()
        self._subscribed.clear()

    def _ensure_task(self) -> None:
        if not self.enabled:
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        if self._resub_event is None:
            self._resub_event = asyncio.Event()
        if self._market_event is None:
            self._market_event = asyncio.Event()
        if self._task is None or self._task.done():
            self._task = loop.create_task(self._run_loop())

    def subscribe_symbols(self, symbols: Iterable[str]) -> None:
        """Ensure active trading symbols are streamed over `ticker` and `ob_l2`."""
        if not self.enabled:
            return
        now = monotonic()
        added = False
        for sym in symbols:
            clean = str(sym or "").strip().upper()
            if not clean:
                continue
            if clean not in self._wanted_at:
                added = True
            self._wanted_at[clean] = now
        self._ensure_task()
        if added and self._resub_event is not None:
            self._resub_event.set()

    def _desired_option_symbols(self, now: float) -> set[str]:
        expired = [s for s, ts in self._wanted_at.items() if now - ts > _SYMBOL_TTL_SEC]
        for s in expired:
            del self._wanted_at[s]
            self._tickers.pop(s, None)
            self._books.pop(s, None)
        return set(self._wanted_at.keys())

    def ingest_message(self, msg: dict[str, Any], *, now: float | None = None) -> bool:
        """Ingest one decoded Delta WS message into local caches. Returns True when price state updated."""
        ts = monotonic() if now is None else now
        if msg.get("type") == "error":
            # Never ignore this: a rejected subscription silently degrades every stop to REST polling.
            logger.error("Delta WS feed rejected a request: %s", msg.get("message"))
            return False
        msg = _legacy_shape(msg)
        msg_type = str(msg.get("type") or "")
        symbol = str(msg.get("symbol") or "").strip().upper()
        if not symbol:
            return False

        if msg_type == "spot_price":
            try:
                price = float(msg.get("price") or 0)
            except (TypeError, ValueError):
                return False
            if price > 0:
                self._spots[symbol] = (ts, price)
            return price > 0

        if msg_type == "v2/ticker":
            quotes = msg.get("quotes") if isinstance(msg.get("quotes"), dict) else {}
            row = {
                "symbol": symbol,
                "product_id": msg.get("product_id"),
                "mark_price": msg.get("mark_price"),
                "spot_price": msg.get("spot_price"),
                "quotes": quotes,
                "greeks": msg.get("greeks") if isinstance(msg.get("greeks"), dict) else None,
                "contract_value": msg.get("contract_value"),
                "contract_type": msg.get("contract_type"),
                "tick_size": msg.get("tick_size"),
                "close": msg.get("close"),
            }
            self._tickers[symbol] = (ts, row)
            if self._market_event is not None and symbol not in _SPOT_SYMBOLS:
                self._market_event.set()
            return True

        if msg_type == "l2_orderbook":
            book = {
                "symbol": symbol,
                "product_id": msg.get("product_id"),
                "buy": _normalize_levels(msg.get("buy")),
                "sell": _normalize_levels(msg.get("sell")),
                "last_sequence_no": msg.get("last_sequence_no"),
                "last_updated_at": msg.get("last_updated_at"),
            }
            self._books[symbol] = (ts, book)
            if self._market_event is not None:
                self._market_event.set()
            return True

        return False

    def fresh_ticker(self, symbol: str, *, max_age: float = _DEFAULT_MAX_AGE_SEC) -> dict[str, Any] | None:
        item = self._tickers.get(symbol.strip().upper())
        if not item:
            return None
        ts, row = item
        if monotonic() - ts > max_age:
            return None
        return row

    def fresh_l2_orderbook(self, symbol: str, *, max_age: float = 2.0) -> dict[str, Any] | None:
        item = self._books.get(symbol.strip().upper())
        if not item:
            return None
        ts, book = item
        if monotonic() - ts > max_age:
            return None
        return book

    def fresh_spot(self, spot_symbol: str, *, max_age: float = _DEFAULT_MAX_AGE_SEC) -> float | None:
        spot = self._spots.get(spot_symbol)
        if spot and monotonic() - spot[0] <= max_age:
            return spot[1]
        row = self.fresh_ticker(spot_symbol, max_age=max_age)
        if not row:
            return None
        raw = row.get("spot_price") or row.get("mark_price") or row.get("close")
        try:
            val = float(raw) if raw is not None else None
        except (TypeError, ValueError):
            return None
        return val if val and val > 0 else None

    def has_live_legs(self, symbols: Iterable[str]) -> bool:
        """True when every leg can be valued from the stream alone (fresh two-sided book and a recent mark)."""
        for symbol in symbols:
            book = self.fresh_l2_orderbook(symbol, max_age=_LEG_BOOK_MAX_AGE_SEC)
            if not book or not _best(book["buy"], highest=True) or not _best(book["sell"], highest=False):
                return False
            ticker = self.fresh_ticker(symbol, max_age=_LEG_TICKER_MAX_AGE_SEC)
            if not ticker or not ticker.get("mark_price"):
                return False
        return True

    def overlay_tickers(self, rows: list[dict[str, Any]], *, max_age: float = _DEFAULT_MAX_AGE_SEC) -> list[dict[str, Any]]:
        """Return ticker list updated in RAM with any fresh WS book quotes, marks and spots."""
        if not (self._tickers or self._books or self._spots) or not rows:
            return rows
        now = monotonic()
        # Capture fresh spots in case option tickers use underlying spot_price
        fresh_btc = self.fresh_spot("BTCUSD", max_age=max_age)
        fresh_xaut = self.fresh_spot("XAUTUSD", max_age=max_age)
        out: list[dict[str, Any]] = []
        changed = False
        for row in rows:
            sym = str(row.get("symbol") or "").upper()
            hit = self._tickers.get(sym)
            ws_row = hit[1] if (hit and now - hit[0] <= max_age) else None
            spot_override = (
                fresh_xaut if "-XAUT-" in sym else fresh_btc if "-BTC-" in sym else None
            )
            book = self.fresh_l2_orderbook(sym, max_age=min(max_age, _LEG_BOOK_MAX_AGE_SEC)) if sym in self._books else None
            if ws_row is None and spot_override is None and book is None:
                out.append(row)
                continue
            updated = dict(row)
            if ws_row is not None:
                if ws_row.get("quotes"):
                    updated["quotes"] = {**(row.get("quotes") or {}), **ws_row["quotes"]}
                if ws_row.get("mark_price") is not None:
                    updated["mark_price"] = ws_row["mark_price"]
                if ws_row.get("spot_price") is not None:
                    updated["spot_price"] = ws_row["spot_price"]
                if ws_row.get("greeks"):
                    updated["greeks"] = {**(row.get("greeks") or {}), **ws_row["greeks"]}
            if book is not None:  # newest source of executable prices, so it wins over ticker quotes
                top = {"best_bid": _best(book["buy"], highest=True), "best_ask": _best(book["sell"], highest=False)}
                updated["quotes"] = {**(updated.get("quotes") or {}), **{k: v for k, v in top.items() if v}}
            if spot_override is not None:
                updated["spot_price"] = str(spot_override)
            changed = True
            out.append(updated)
        return out if changed else rows

    async def wait_for_update(self, timeout: float) -> bool:
        """Wait until either a subscribed WS market update arrives or `timeout` elapses."""
        if timeout <= 0:
            return False
        if not self.enabled or self._market_event is None or self._ws is None:
            await asyncio.sleep(timeout)
            return False
        # A quote may already have arrived during the minimum tick interval.
        try:
            await asyncio.wait_for(self._market_event.wait(), timeout=timeout)
            self._market_event.clear()
            return True
        except TimeoutError:
            return False

    async def _send_channels(self, ws: Any, action: str, opt_symbols: Iterable[str], *, spots: bool = False) -> None:
        """One frame per channel: Delta rejects a whole frame when any single channel in it is invalid."""
        options = sorted(opt_symbols)
        channels = {"ticker": [*(_SPOT_SYMBOLS if spots else ()), *options], "ob_l2": options}
        if spots:
            channels["spot_price"] = sorted(_SPOT_INDEX)
        for name, symbols in channels.items():
            if symbols:
                payload = {"channels": [{"name": name, "symbols": symbols}]}
                await ws.send(json.dumps({"type": action, "payload": payload}))

    async def _run_loop(self) -> None:
        next_sweep = 0.0
        attempt = 0
        url = settings.delta_ws_url.strip()
        while self.enabled:
            try:
                async with websockets.connect(
                    url,
                    ping_interval=20,
                    ping_timeout=20,
                    open_timeout=10,
                    close_timeout=5,
                ) as ws:
                    self._ws = ws
                    attempt = 0
                    desired = self._desired_option_symbols(monotonic())
                    await self._send_channels(ws, "subscribe", desired, spots=True)
                    self._subscribed = set(desired)
                    logger.info("Delta WS feed connected (%s, %d active option symbols)", url, len(desired))
                    while self.enabled:
                        if self._resub_event is not None and (self._resub_event.is_set() or monotonic() >= next_sweep):
                            self._resub_event.clear()
                            now = monotonic()
                            next_sweep = now + 15.0
                            desired = self._desired_option_symbols(now)
                            removed = self._subscribed - desired
                            added = desired - self._subscribed
                            await self._send_channels(ws, "unsubscribe", removed)
                            await self._send_channels(ws, "subscribe", added)
                            self._subscribed = desired

                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=1.0)
                        except TimeoutError:
                            continue
                        try:
                            payload = json.loads(raw)
                        except ValueError:
                            continue
                        if isinstance(payload, dict):
                            self.ingest_message(payload)
            except asyncio.CancelledError:
                raise
            except (OSError, TimeoutError, websockets.WebSocketException, RuntimeError) as exc:
                self._ws = None
                self.clear()
                if not self.enabled:
                    break
                delay = _RECONNECT_BACKOFF_SEC[min(attempt, len(_RECONNECT_BACKOFF_SEC) - 1)]
                attempt += 1
                logger.warning("Delta WS feed reconnecting in %.1fs (%s: %s)", delay, type(exc).__name__, exc)
                await asyncio.sleep(delay)
        self._ws = None


_market_feed = DeltaMarketFeed()


def market_feed() -> DeltaMarketFeed:
    return _market_feed


def enable_ws_market_feed() -> None:
    _market_feed.start()


async def stop_ws_market_feed() -> None:
    await _market_feed.stop()


def subscribe_market_symbols(symbols: Iterable[str]) -> None:
    _market_feed.subscribe_symbols(symbols)
