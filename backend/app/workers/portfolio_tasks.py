import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, or_, select, update

from app.db.database import sessions
from app.models.portfolio_models import ActiveTradeSnapshot
from app.models.user_models import User
from app.services import mailer
from app.services.algo_engine import run_active_algos_tick
from app.services.delta_credentials import env_delta_credentials
from app.services.email_notifications import (
    flush_pending_emails,
    send_account_digest_email,
)
from app.services.portfolio_services import (
    capture_active_snapshot,
)

try:
    from app.workers.worker import worker
except ModuleNotFoundError:
    class _NoopWorker:
        def task(self, *args, **kwargs):
            return lambda fn: fn

    worker = _NoopWorker()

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


@worker.task(name="app.workers.portfolio_tasks.track_active_portfolios", ignore_result=True, soft_time_limit=50, time_limit=55)
def track_active_portfolios() -> int:
    return asyncio.run(_track_all_accounts())


async def _run_scheduled_account_digests() -> int:
    """Send periodic AI account digest emails based on interval or scheduled daily IST time (default 09:00)."""
    from app.services.email_notifications import IST

    if not mailer.configured():
        return 0
    sent_count = 0
    now_utc = datetime.now(UTC)
    now_ist = now_utc.astimezone(IST)
    async with sessions() as db:
        candidates = (
            await db.execute(
                select(User.id, User.digest_interval_minutes, User.digest_time_ist, User.digest_last_sent_at).where(
                    User.email_alerts_enabled.is_(True),
                    User.email.is_not(None),
                    User.digest_email_enabled.is_(True),
                )
            )
        ).all()
    for uid, raw_interval, raw_time_ist, last_sent in candidates:
        interval_mins = max(5, int(raw_interval or 60))
        if interval_mins >= 1440:
            try:
                hh, mm = map(int, str(raw_time_ist or "09:00").split(":"))
            except ValueError:
                hh, mm = 9, 0
            today_target_ist = now_ist.replace(hour=hh, minute=mm, second=0, microsecond=0)
            if now_ist < today_target_ist:
                continue
            target_utc = today_target_ist.astimezone(UTC)
            if last_sent is not None:
                last_ts = last_sent if last_sent.tzinfo else last_sent.replace(tzinfo=UTC)
                if last_ts >= target_utc:
                    continue
            cutoff = target_utc
        else:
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
        sent = False
        async with sessions.begin() as send_db:
            user_obj = await send_db.scalar(select(User).where(User.id == uid))
            if user_obj is None:
                continue
            try:
                if await send_account_digest_email(send_db, user_obj):
                    sent_count += 1
                    sent = True
            except Exception:
                logger.warning("Scheduled digest email failed for user_id=%s", uid, exc_info=True)
        if not sent:
            # Roll back the claim so transient SMTP failures retry on the next tick instead of skipping 24h.
            async with sessions.begin() as rollback_db:
                await rollback_db.execute(
                    update(User)
                    .where(User.id == uid, User.digest_last_sent_at == now_utc)
                    .values(digest_last_sent_at=last_sent)
                )
    return sent_count


async def _with_email_flush(coro) -> int:
    result = await coro
    await flush_pending_emails()
    return result


@worker.task(name="app.workers.portfolio_tasks.run_active_algos", ignore_result=True, soft_time_limit=20, time_limit=25)
def run_active_algos() -> int:
    return asyncio.run(_with_email_flush(run_active_algos_tick()))


@worker.task(name="app.workers.portfolio_tasks.send_scheduled_digests", ignore_result=True, soft_time_limit=120, time_limit=150)
def send_scheduled_digests() -> int:
    return asyncio.run(_with_email_flush(_run_scheduled_account_digests()))
