import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, or_, select, update

from app.db.database import LOCK_PROTECTION, sessions, try_xact_lock
from app.models.portfolio_models import ActiveTradeSnapshot
from app.models.user_models import User
from app.services.algo_engine import run_active_algos_tick
from app.services.delta_credentials import env_delta_credentials
from app.services.email_notifications import (
    flush_pending_emails,
    send_account_digest_email,
)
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
        cutoff = datetime.now(UTC) - timedelta(days=7)
        await db.execute(
            delete(ActiveTradeSnapshot).where(ActiveTradeSnapshot.sampled_at < cutoff)
        )
    await flush_pending_emails()
    return captured


@worker.task(name="app.workers.portfolio_tasks.track_active_portfolios")
def track_active_portfolios() -> int:
    return asyncio.run(_track_all_accounts())


PROTECTION_CONCURRENCY = 8


async def _check_one_protection(user_id: int) -> bool:
    async with sessions.begin() as db:
        if not await try_xact_lock(db, LOCK_PROTECTION, user_id):
            return False  # previous tick still checking this account
        user = await db.get(User, user_id)
        try:
            return bool(await check_account_balance_protection(db, user))
        except Exception:
            logger.warning("Failed balance protection check for user_id=%s", user_id, exc_info=True)
            return False


async def _check_all_balance_protections() -> int:
    """Every protected account concurrently so one slow Delta call can't delay everyone's stop loss."""
    async with sessions() as db:
        user_ids = list(
            (
                await db.scalars(
                    select(User.id).where(
                        User.delta_key_encrypted.is_not(None),
                        or_(
                            User.balance_protection_enabled.is_(True),
                            User.balance_protection_breakeven_enabled.is_(True),
                            User.balance_protection_trailing_enabled.is_(True),
                        ),
                    )
                )
            ).all()
        )
    sem = asyncio.Semaphore(PROTECTION_CONCURRENCY)

    async def guarded(uid: int) -> bool:
        async with sem:
            try:
                return await _check_one_protection(uid)
            except Exception:
                logger.warning("Balance protection tick failed for user_id=%s", uid, exc_info=True)
                return False

    triggered = sum(await asyncio.gather(*(guarded(u) for u in user_ids)))
    await flush_pending_emails()
    return triggered


async def _run_scheduled_account_digests() -> int:
    """Send periodic AI account digest emails for users whose configured interval has elapsed."""
    sent_count = 0
    now_utc = datetime.now(UTC)
    async with sessions() as db:
        candidates = (
            await db.execute(
                select(User.id, User.digest_interval_minutes, User.digest_last_sent_at).where(
                    User.smtp_enabled.is_(True),
                    User.smtp_host.is_not(None),
                    User.digest_email_enabled.is_(True),
                )
            )
        ).all()
    for uid, raw_interval, last_sent in candidates:
        interval_mins = max(5, int(raw_interval or 60))
        if last_sent is not None:
            last_ts = last_sent if last_sent.tzinfo else last_sent.replace(tzinfo=UTC)
            if (now_utc - last_ts) < timedelta(minutes=interval_mins):
                continue
        cutoff = now_utc - timedelta(minutes=interval_mins)
        async with sessions.begin() as claim_db:
            claimed = (
                await claim_db.execute(
                    update(User)
                    .where(
                        User.id == uid,
                        or_(
                            User.digest_last_sent_at.is_(None),
                            User.digest_last_sent_at <= cutoff,
                        ),
                    )
                    .values(digest_last_sent_at=now_utc)
                    .returning(User.id)
                )
            ).first()
        if claimed is None:
            continue
        async with sessions.begin() as send_db:
            user_obj = await send_db.scalar(select(User).where(User.id == uid))
            if user_obj is None:
                continue
            try:
                if await send_account_digest_email(send_db, user_obj):
                    sent_count += 1
            except Exception:
                logger.warning("Scheduled digest email failed for user_id=%s", uid, exc_info=True)
    return sent_count


async def _with_email_flush(coro) -> int:
    result = await coro
    await flush_pending_emails()
    return result


@worker.task(name="app.workers.portfolio_tasks.check_balance_protection")
def check_balance_protection() -> int:
    return asyncio.run(_with_email_flush(_check_all_balance_protections()))


@worker.task(name="app.workers.portfolio_tasks.run_active_algos")
def run_active_algos() -> int:
    return asyncio.run(_with_email_flush(run_active_algos_tick()))


@worker.task(name="app.workers.portfolio_tasks.send_scheduled_digests")
def send_scheduled_digests() -> int:
    return asyncio.run(_with_email_flush(_run_scheduled_account_digests()))
