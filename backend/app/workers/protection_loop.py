"""Always-on balance protection: re-checks every protected account every PROTECTION_INTERVAL_MS (default 250ms).

Replaces the 1s Celery Beat task: Beat can't go sub-second and every Celery task pays for a new event loop,
DB connection and TLS handshake. Run with `python -m app.workers.protection_loop`.
"""

import asyncio
import logging
from pathlib import Path
from time import monotonic

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import settings
from app.db.database import (
    ASYNC_CONNECT_ARGS,
    ASYNC_DB_URL,
    LOCK_PROTECTION,
    try_xact_lock,
)
from app.integrations.delta_exchange.client import (
    DELTA_QUOTA_UNITS_PER_SEC,
    RateLimited,
    use_shared_http_client,
)
from app.models.user_models import User
from app.services.portfolio_services import check_account_balance_protection

logger = logging.getLogger(__name__)

POSITIONS_COST = 3  # Delta "Get Open Positions" weight, charged to the user's own quota
USER_QUOTA_SHARE = 0.3  # leave 70% of each user's quota for orders, the UI, algos and snapshots
USER_REFRESH_SECONDS = 5.0
ERROR_BACKOFF_SECONDS = 5.0
TICK_TIMEOUT_SECONDS = 10.0
CONCURRENCY = 8
HEARTBEAT_PATH = Path("/tmp/protection-heartbeat")  # mtime = last completed round; compose healthcheck reads it


def loop_interval_seconds(requested_ms: int) -> float:
    """Never poll a user's positions faster than their quota share allows."""
    floor = POSITIONS_COST / (DELTA_QUOTA_UNITS_PER_SEC * USER_QUOTA_SHARE)
    return max(requested_ms / 1000.0, floor)


async def _protected_user_ids(sessions) -> list[int]:
    async with sessions() as db:
        rows = await db.scalars(
            select(User.id).where(
                User.delta_key_encrypted.is_not(None),
                or_(
                    User.balance_protection_enabled.is_(True),
                    User.balance_protection_breakeven_enabled.is_(True),
                    User.balance_protection_trailing_enabled.is_(True),
                ),
            )
        )
        return list(rows.all())


async def _check_user(sessions, user_id: int) -> None:
    async with sessions.begin() as db:
        if not await try_xact_lock(db, LOCK_PROTECTION, user_id):
            return  # an API refresh or previous tick is still evaluating this account
        user = await db.get(User, user_id)
        await check_account_balance_protection(db, user)


async def run_forever() -> None:
    # Persistent pool: this process lives for days, so reuse connections instead of NullPool churn.
    engine = create_async_engine(
        ASYNC_DB_URL, pool_size=4, max_overflow=4, pool_pre_ping=True, pool_recycle=300, connect_args=ASYNC_CONNECT_ARGS
    )
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    use_shared_http_client()
    interval = loop_interval_seconds(settings.protection_interval_ms)
    logger.warning("Balance protection loop started: every %.0fms", interval * 1000)
    sem = asyncio.Semaphore(CONCURRENCY)
    user_ids: list[int] = []
    next_refresh = 0.0
    paused_until: dict[int, float] = {}

    async def guarded(uid: int) -> None:
        async with sem:
            await asyncio.wait_for(_check_user(sessions, uid), TICK_TIMEOUT_SECONDS)

    while True:
        started = monotonic()
        if started >= next_refresh:
            try:
                user_ids = await asyncio.wait_for(_protected_user_ids(sessions), TICK_TIMEOUT_SECONDS)
            except Exception:
                logger.exception("Could not load protected users; keeping previous list")
            next_refresh = started + USER_REFRESH_SECONDS
        due = [u for u in user_ids if paused_until.get(u, 0.0) <= started]
        results = await asyncio.gather(*(guarded(u) for u in due), return_exceptions=True)
        for uid, res in zip(due, results, strict=True):
            if isinstance(res, RateLimited):
                paused_until[uid] = monotonic() + res.reset_seconds
                logger.warning("Delta 429 for user_id=%s; pausing %.1fs", uid, res.reset_seconds)
            elif isinstance(res, BaseException):
                paused_until[uid] = monotonic() + ERROR_BACKOFF_SECONDS
                logger.warning("Protection check failed for user_id=%s: %r", uid, res)
        HEARTBEAT_PATH.touch()
        await asyncio.sleep(max(0.0, interval - (monotonic() - started)))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    asyncio.run(run_forever())
