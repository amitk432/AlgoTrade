import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select

from app.db.database import sessions
from app.models.portfolio_models import ActiveTradeSnapshot
from app.models.user_models import User
from app.services.delta_credentials import env_delta_credentials
from app.services.portfolio_services import capture_active_snapshot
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
