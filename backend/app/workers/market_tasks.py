import asyncio

from redis import Redis

from app.core.config import settings
from app.integrations.delta_exchange.market_data import quote
from app.workers.worker import worker


@worker.task
def cache_quote(symbol):
    price = asyncio.run(quote(symbol))
    with Redis.from_url(settings.redis_url) as redis:
        redis.setex("quote:" + symbol, 15, str(price))
    return price
