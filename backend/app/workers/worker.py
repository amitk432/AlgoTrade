from celery import Celery

from app.core.config import settings

worker = Celery(
    "research",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["app.workers.backtest_tasks", "app.workers.portfolio_tasks"],
)
worker.conf.result_expires = 86400
worker.conf.worker_prefetch_multiplier = 1
worker.conf.task_acks_late = True
worker.conf.beat_schedule = {
    "track-active-portfolio-1m": {
        "task": "app.workers.portfolio_tasks.track_active_portfolios",
        "schedule": 60.0,
        "options": {"expires": 50.0},
    },
    "check-balance-protection-10s": {
        "task": "app.workers.portfolio_tasks.check_balance_protection",
        "schedule": 10.0,
        "options": {"expires": 8.0},
    },
}
worker.set_default()
