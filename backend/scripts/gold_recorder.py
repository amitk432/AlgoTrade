"""Continuous Gold tick recorder (public WebSocket, no credentials).

  python -m scripts.gold_recorder [--symbol XAUTUSD] [--seconds N]

Records every public message for the symbol — trades (`all_trades`), top of book (`l1_orderbook`), mark
(`mark_price`), funding (`funding_rate`) and `v2/ticker` — as raw JSON lines with the local receive time:
  gold-data/ticks/{symbol}/{YYYY-MM-DD}/{HH}.jsonl     (UTC hour files, append-only; never rewritten)
  gold-data/ticks/{symbol}/sessions.jsonl              connect / disconnect / sequence-gap events
Recording only starts now: Delta publishes no historical tick archive, so ticks before the first session do not
exist here and nothing is back-filled. Reconnects with capped exponential backoff; every outage is a logged gap.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
import time
from datetime import UTC, datetime

import websockets

from app.core.config import settings

WS_URL = "wss://socket.india.delta.exchange"
CHANNELS = ("all_trades", "l1_orderbook", "mark_price", "funding_rate", "v2/ticker")


def _base(symbol: str):
    return settings.gold_data_dir / "ticks" / symbol


def _log(symbol: str, ev: dict) -> None:
    p = _base(symbol) / "sessions.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    with p.open("a") as f:
        f.write(json.dumps({"at": datetime.now(UTC).isoformat(), **ev}) + "\n")


def subscribe_msg(symbol: str) -> str:
    chans = [{"name": c, "symbols": [f"MARK:{symbol}" if c == "mark_price" else symbol]} for c in CHANNELS]
    return json.dumps({"type": "subscribe", "payload": {"channels": chans}})


class HourWriter:
    def __init__(self, symbol: str):
        self.symbol, self.key, self.f = symbol, None, None
        self.count = 0

    def write(self, recv_s: float, raw: str) -> None:
        now = datetime.fromtimestamp(recv_s, UTC)
        key = now.strftime("%Y-%m-%d/%H")
        if key != self.key:
            self.close()
            p = _base(self.symbol) / f"{key}.jsonl"
            p.parent.mkdir(parents=True, exist_ok=True)
            self.f, self.key = p.open("a"), key
        self.f.write(f'{{"recv_us":{int(recv_s * 1e6)},"msg":{raw}}}\n')
        self.count += 1

    def close(self) -> None:
        if self.f:
            self.f.close()
            self.f = None


async def record(symbol: str, seconds: float | None = None) -> int:
    out = HourWriter(symbol)
    deadline = time.time() + seconds if seconds else None
    backoff = 1.0
    last_seq = None
    try:
        while deadline is None or time.time() < deadline:
            try:
                async with websockets.connect(WS_URL, open_timeout=15, ping_interval=20, max_size=2**22) as ws:
                    await ws.send(subscribe_msg(symbol))
                    _log(symbol, {"event": "connected"})
                    backoff = 1.0
                    while deadline is None or time.time() < deadline:
                        try:
                            raw = await asyncio.wait_for(ws.recv(), timeout=30)
                        except TimeoutError:
                            _log(symbol, {"event": "silent_30s"})
                            continue
                        out.write(time.time(), raw)
                        if '"l1_orderbook"' in raw:
                            seq = json.loads(raw).get("last_sequence_no")
                            if last_seq is not None and seq is not None and seq < last_seq:
                                _log(symbol, {"event": "sequence_regression", "prev": last_seq, "seq": seq})
                            last_seq = seq
            except (OSError, websockets.WebSocketException) as e:
                _log(symbol, {"event": "disconnected", "error": f"{type(e).__name__}: {e}", "retry_s": backoff})
                last_seq = None
                await asyncio.sleep(backoff + random.uniform(0, backoff / 2))
                backoff = min(backoff * 2, 60)
    finally:
        out.close()
        _log(symbol, {"event": "stopped", "messages": out.count})
    return out.count


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbol", default="XAUTUSD")
    ap.add_argument("--seconds", type=float)
    a = ap.parse_args(argv)
    n = asyncio.run(record(a.symbol, a.seconds))
    print(f"recorded {n} messages")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
