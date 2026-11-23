import json

from websockets.asyncio.client import connect


async def ticker_stream(url, symbol):
    async with connect(url, open_timeout=10) as socket:
        await socket.send(
            json.dumps(
                {
                    "type": "subscribe",
                    "payload": {
                        "channels": [{"name": "v2/ticker", "symbols": [symbol]}]
                    },
                }
            )
        )
        async for message in socket:
            event = json.loads(message)
            if event.get("symbol") == symbol and "mark_price" in event:
                yield event
