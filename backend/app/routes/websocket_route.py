import re

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from websockets.exceptions import WebSocketException

from app.core.config import settings
from app.integrations.delta_exchange.mapper import price_of
from app.integrations.delta_exchange.websocket_client import ticker_stream

router = APIRouter()


@router.websocket("/ws/{symbol}")
async def stream(socket: WebSocket, symbol: str):
    if not re.fullmatch(r"[A-Z0-9_-]{2,40}", symbol):
        await socket.close(code=1008)
        return
    await socket.accept()
    try:
        async for event in ticker_stream(settings.delta_ws_url, symbol):
            await socket.send_json({"symbol": symbol, "price": price_of(event)})
    except WebSocketDisconnect:
        return
    except (OSError, WebSocketException, ValueError):
        await socket.close(code=1011)
