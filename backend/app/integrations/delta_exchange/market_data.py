from app.integrations.delta_exchange.client import fetch
from app.integrations.delta_exchange.mapper import price_of


async def quote(symbol):
    ticker = await fetch("tickers/" + symbol)
    return price_of(ticker)
