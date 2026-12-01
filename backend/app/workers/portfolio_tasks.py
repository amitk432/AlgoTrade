import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, or_, select

from app.db.database import sessions
from app.models.portfolio_models import ActiveTradeSnapshot
from app.models.user_models import User
from app.services.algo_engine import run_active_algos_tick
from app.services.delta_credentials import env_delta_credentials
from app.services.portfolio_services import (
    capture_active_snapshot,
    check_account_balance_protection,
)
from app.workers.worker import worker

logger = logging.getLogger(__name__)


async def _track_all_accounts() -> int:
    captured = 0
    async with sessions.begin() as db:
        users = (
            await db.scalars(
                select(User).where(User.delta_key_encrypted.is_not(None))
            )
        ).all()
        for u in users:
            try:
                if await capture_active_snapshot(db, u):
                    captured += 1
            except Exception:
                logger.warning("Failed 1m portfolio capture for user_id=%s", u.id, exc_info=True)
        if env_delta_credentials() is not None:
            try:
                if await capture_active_snapshot(db, None):
                    captured += 1
            except Exception:
                logger.warning("Failed 1m portfolio capture for operator account", exc_info=True)
        cutoff = datetime.now(UTC) - timedelta(days=45)
        await db.execute(
            delete(ActiveTradeSnapshot).where(ActiveTradeSnapshot.sampled_at < cutoff)
        )
    return captured


@worker.task(name="app.workers.portfolio_tasks.track_active_portfolios")
def track_active_portfolios() -> int:
    return asyncio.run(_track_all_accounts())


async def _check_all_balance_protections() -> int:
    triggered = 0
    async with sessions.begin() as db:
        users = (
            await db.scalars(
                select(User).where(
                    User.delta_key_encrypted.is_not(None),
                    or_(
                        User.balance_protection_enabled.is_(True),
                        User.balance_protection_breakeven_enabled.is_(True),
                        User.balance_protection_trailing_enabled.is_(True),
                    ),
                )
            )
        ).all()
        for u in users:
            try:
                if await check_account_balance_protection(db, u):
                    triggered += 1
            except Exception:
                logger.warning("Failed balance protection check for user_id=%s", u.id, exc_info=True)
    return triggered


@worker.task(name="app.workers.portfolio_tasks.check_balance_protection")
def check_balance_protection() -> int:
    triggered = asyncio.run(_check_all_balance_protections())
    algos_processed = asyncio.run(run_active_algos_tick())
    return triggered + algos_processed
