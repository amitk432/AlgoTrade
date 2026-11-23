from celery import Celery

from app.core.config import settings

worker = Celery(
    "research",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.workers.backtest_tasks", "app.workers.market_tasks"],
)
worker.conf.result_expires = 86400
