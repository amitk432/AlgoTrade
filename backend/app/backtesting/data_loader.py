from app.backtesting.validators import validate
from app.integrations.delta_exchange.client import fetch


async def candles(symbol, start, end):
    raw = await fetch(
        "history/candles", symbol=symbol, resolution="1h", start=start, end=end
    )
    bars = sorted(raw, key=lambda bar: bar["time"])
    validate(bars)
    return bars
