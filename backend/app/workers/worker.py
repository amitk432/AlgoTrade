import threading

from celery import Celery, Task

from app.core.config import settings

_local_progress = threading.local()


class _LocalAwareTask(Task):
    """Route update_state to an in-process callback during local fallback runs."""

    def update_state(self, task_id=None, state=None, meta=None, **kwargs):
        callback = getattr(_local_progress, "callback", None)
        if callback is not None:
            callback(state, meta)
            return None
        return super().update_state(task_id=task_id, state=state, meta=meta, **kwargs)


worker = Celery(
    "research",
    broker=settings.redis_url,
    backend=settings.redis_url,
    task_cls=_LocalAwareTask,
    include=["app.workers.backtest_tasks", "app.workers.portfolio_tasks"],
)
worker.conf.result_expires = 86400
worker.conf.worker_prefetch_multiplier = 1
worker.conf.task_acks_late = True
# Protection/algo ticks get their own queue + worker so long backtest sweeps can't starve stop losses.
# Only the 1s algo tick is latency-critical; snapshots/digests (HTTP, LLM, SMTP) go to the default queue so they
# can never occupy the realtime slots and make algo SL/TP ticks expire.
worker.conf.task_routes = {"app.workers.portfolio_tasks.run_active_algos": {"queue": "realtime"}}
worker.conf.beat_schedule = {
    "track-active-portfolio-1m": {
        "task": "app.workers.portfolio_tasks.track_active_portfolios",
        "schedule": 60.0,
        "options": {"expires": 50.0},
    },
    # Balance protection is not here: it runs every 250ms in its own process (app/workers/protection_loop.py).
    "run-active-algos-1s": {
        "task": "app.workers.portfolio_tasks.run_active_algos",
        "schedule": 1.0,
        "options": {"expires": 0.9},
    },
    "send-scheduled-digests-1m": {
        "task": "app.workers.portfolio_tasks.send_scheduled_digests",
        "schedule": 60.0,
        "options": {"expires": 50.0},
    },
}
worker.set_default()
