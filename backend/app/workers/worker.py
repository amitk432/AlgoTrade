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
    include=["app.workers.backtest_tasks", "app.workers.mt5_tasks"]
    + ([] if settings.app_mode == "backtesting" else ["app.workers.portfolio_tasks"]),
)
if settings.low_memory_mode:
    worker.conf.broker_transport_options = {"visibility_timeout": 6 * 3600}
    worker.conf.task_publish_retry = False
    worker.conf.redis_socket_timeout = 5
    worker.conf.redis_socket_connect_timeout = 3
worker.conf.result_expires = 86400
worker.conf.worker_prefetch_multiplier = 1
worker.conf.task_acks_late = True
# Protection and 1s algo ticks run in dedicated single-loop services (`protection_loop.py` / `algo_loop.py`);
# Celery handles backtests plus 60s portfolio snapshots and digest emails so periodic tasks never block exits.
worker.conf.task_routes = {"mt5.replay": {"queue": "mt5"}, "app.workers.portfolio_tasks.run_active_algos": {"queue": "realtime"}}
worker.conf.beat_schedule = {
    "track-active-portfolio-1m": {
        "task": "app.workers.portfolio_tasks.track_active_portfolios",
        "schedule": 60.0,
        "options": {"expires": 50.0},
    },
    # Balance protection runs in app/workers/protection_loop.py; algo ticks run in app/workers/algo_loop.py.
    "send-scheduled-digests-1m": {
        "task": "app.workers.portfolio_tasks.send_scheduled_digests",
        "schedule": 60.0,
        "options": {"expires": 50.0},
    },
}
if settings.app_mode == "backtesting":
    worker.conf.beat_schedule = {}
    worker.conf.task_routes = {"mt5.replay": {"queue": "mt5"}}
worker.set_default()
