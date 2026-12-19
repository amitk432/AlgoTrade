"""Real-time Delta Exchange India WebSocket market feed (`v2/ticker` and `l2_orderbook`).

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
_SYMBOL_TTL_SEC = 180.0
_RECONNECT_BACKOFF_SEC = (1.0, 2.0, 5.0, 10.0, 15.0)
_DEFAULT_MAX_AGE_SEC = 3.0


def _ws_env_allowed() -> bool:
    raw = os.getenv("WS_MARKET_FEED", "true").strip().lower()
    return raw not in {"0", "false", "no", "off"}


def _normalize_levels(raw_levels: Any) -> list[dict[str, Any]]:
    """Normalize WS `l2_orderbook` levels so both `price` and `limit_price` callers work identically."""
    out: list[dict[str, Any]] = []
    if not isinstance(raw_levels, list):
        return out
    for lvl in raw_levels:
        if not isinstance(lvl, dict):
            continue
        px = lvl.get("price") if lvl.get("price") is not None else lvl.get("limit_price")
        sz = lvl.get("size")
        if px is None or sz is None:
            continue
        out.append({"price": str(px), "size": sz})
    return out


class DeltaMarketFeed:
    """In-memory real-time quote and L2 book cache populated via Delta WebSockets."""

    def __init__(self) -> None:
        self.enabled: bool = False
        self._task: asyncio.Task[None] | None = None
        self._tickers: dict[str, tuple[float, dict[str, Any]]] = {}
        self._books: dict[str, tuple[float, dict[str, Any]]] = {}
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
        """Ensure active trading symbols are streamed over `v2/ticker` and `l2_orderbook`."""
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
        msg_type = str(msg.get("type") or "")
        symbol = str(msg.get("symbol") or "").strip().upper()
        if not symbol:
            return False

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
        row = self.fresh_ticker(spot_symbol, max_age=max_age)
        if not row:
            return None
        raw = row.get("spot_price") or row.get("mark_price") or row.get("close")
        try:
            val = float(raw) if raw is not None else None
        except (TypeError, ValueError):
            return None
        return val if val and val > 0 else None

    def overlay_tickers(self, rows: list[dict[str, Any]], *, max_age: float = _DEFAULT_MAX_AGE_SEC) -> list[dict[str, Any]]:
        """Return ticker list updated in RAM with any fresh WS `v2/ticker` quotes/marks/spots."""
        if not self._tickers or not rows:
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
            if ws_row is None and spot_override is None:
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
            if spot_override is not None and (ws_row is None or ws_row.get("spot_price") is None):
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

    async def _send_subscriptions(self, ws: Any, opt_symbols: set[str]) -> None:
        channels: list[dict[str, Any]] = [
            {"name": "v2/ticker", "symbols": [*_SPOT_SYMBOLS, *sorted(opt_symbols)]},
        ]
        if opt_symbols:
            channels.append({"name": "l2_orderbook", "symbols": sorted(opt_symbols)})
        await ws.send(json.dumps({"type": "subscribe", "payload": {"channels": channels}}))

    async def _run_loop(self) -> None:
        next_sweep = 0.0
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
                    await self._send_subscriptions(ws, desired)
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
                            if removed:
                                await ws.send(
                                    json.dumps(
                                        {
                                            "type": "unsubscribe",
                                            "payload": {
                                                "channels": [
                                                    {"name": "v2/ticker", "symbols": sorted(removed)},
                                                    {"name": "l2_orderbook", "symbols": sorted(removed)},
                                                ]
                                            },
                                        }
                                    )
                                )
                            if added:
                                await ws.send(
                                    json.dumps(
                                        {
                                            "type": "subscribe",
                                            "payload": {
                                                "channels": [
                                                    {"name": "v2/ticker", "symbols": sorted(added)},
                                                    {"name": "l2_orderbook", "symbols": sorted(added)},
                                                ]
                                            },
                                        }
                                    )
                                )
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
