"""Always-on balance protection: re-checks every protected account every PROTECTION_INTERVAL_MS (default 250ms).

Replaces the 1s Celery Beat task: Beat can't go sub-second and every Celery task pays for a new event loop,
DB connection and TLS handshake. Run with `python -m app.workers.protection_loop`.
"""

import asyncio
import logging
from dataclasses import dataclass
from pathlib import Path
from time import monotonic

from fastapi import HTTPException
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
    DeltaClient,
    RateLimited,
    close_shared_http_client,
    use_shared_http_client,
)
from app.integrations.delta_exchange.ws_feed import (
    enable_ws_market_feed,
    stop_ws_market_feed,
)
from app.models.user_models import User
from app.services.delta_credentials import resolve_user_delta_credentials
from app.services.portfolio_services import (
    _num,
    _reset_protection_trail_state,
    check_account_balance_protection,
)
from app.services.trading_permissions import CLOSE_ONLY, READ_ONLY, normalize_mode

logger = logging.getLogger(__name__)

POSITIONS_COST = 3  # Delta "Get Open Positions" weight, charged to the user's own quota
USER_QUOTA_SHARE = 0.3  # leave 70% of each user's quota for orders, the UI, algos and snapshots
USER_REFRESH_SECONDS = 15.0
IDLE_POLL_SECONDS = 3.0
AUTH_ERROR_BACKOFF_SECONDS = 300.0
ERROR_BACKOFF_SECONDS = 10.0
TICK_TIMEOUT_SECONDS = 10.0
CONCURRENCY = 8
HEARTBEAT_PATH = Path("/tmp/protection-heartbeat")  # mtime = last completed round; compose healthcheck reads it


def loop_interval_seconds(requested_ms: int) -> float:
    """Never poll a user's positions faster than their quota share allows."""
    floor = POSITIONS_COST / (DELTA_QUOTA_UNITS_PER_SEC * USER_QUOTA_SHARE)
    return max(requested_ms / 1000.0, floor)


@dataclass
class _ProtectedAccount:
    user_id: int
    creds: tuple[str, str]
    permission: str
    needs_reset: bool


async def _load_protected_accounts(sessions) -> list[_ProtectedAccount]:
    async with sessions() as db:
        rows = (
            await db.execute(
                select(
                    User.id,
                    User.delta_key_encrypted,
                    User.trading_mode,
                    User.balance_protection_peak_pnl_usd,
                    User.balance_protection_locked_floor_usd,
                ).where(
                    User.delta_key_encrypted.is_not(None),
                    or_(
                        User.balance_protection_enabled.is_(True),
                        User.balance_protection_breakeven_enabled.is_(True),
                        User.balance_protection_trailing_enabled.is_(True),
                    ),
                )
            )
        ).all()
    accounts: list[_ProtectedAccount] = []
    for row in rows:
        mode = normalize_mode(row.trading_mode or CLOSE_ONLY)
        if mode == READ_ONLY:
            continue
        creds = resolve_user_delta_credentials(row)
        if creds is None:
            continue
        needs_reset = (
            row.balance_protection_peak_pnl_usd is not None
            or row.balance_protection_locked_floor_usd is not None
        )
        accounts.append(_ProtectedAccount(row.id, creds, mode, needs_reset))
    return accounts


async def _check_user(
    sessions,
    acct: _ProtectedAccount,
    has_open_by_uid: dict[int, bool],
    idle_until_by_uid: dict[int, float],
) -> None:
    now = monotonic()
    if not has_open_by_uid.get(acct.user_id, True) and now < idle_until_by_uid.get(acct.user_id, 0.0):
        return

    client = DeltaClient(*acct.creds, permission=acct.permission)
    positions_raw = await client.margined_positions()
    has_open = any(_num(p.get("size")) != 0 for p in positions_raw)
    has_open_by_uid[acct.user_id] = has_open

    if not has_open:
        idle_until_by_uid[acct.user_id] = monotonic() + IDLE_POLL_SECONDS
        if not acct.needs_reset:
            return
        async with sessions.begin() as db:
            if not await try_xact_lock(db, LOCK_PROTECTION, acct.user_id):
                return
            user = await db.get(User, acct.user_id)
            await _reset_protection_trail_state(db, user)
            acct.needs_reset = False
        return

    idle_until_by_uid[acct.user_id] = 0.0
    async with sessions.begin() as db:
        if not await try_xact_lock(db, LOCK_PROTECTION, acct.user_id):
            return  # an API refresh or previous tick is still evaluating this account
        user = await db.get(User, acct.user_id)
        await check_account_balance_protection(db, user, positions_raw=positions_raw)
        acct.needs_reset = bool(
            user
            and (
                user.balance_protection_peak_pnl_usd is not None
                or user.balance_protection_locked_floor_usd is not None
            )
        )


async def run_forever() -> None:
    # Persistent pool: this process lives for days, so reuse connections instead of NullPool churn.
    engine = create_async_engine(
        ASYNC_DB_URL, pool_size=3, max_overflow=3, pool_pre_ping=True, pool_recycle=300, connect_args=ASYNC_CONNECT_ARGS
    )
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    use_shared_http_client()
    enable_ws_market_feed()
    interval = loop_interval_seconds(settings.protection_interval_ms)
    logger.warning("Balance protection loop started: every %.0fms (idle poll %.1fs)", interval * 1000, IDLE_POLL_SECONDS)
    sem = asyncio.Semaphore(CONCURRENCY)
    accounts: list[_ProtectedAccount] = []
    next_refresh = 0.0
    paused_until: dict[int, float] = {}
    has_open_by_uid: dict[int, bool] = {}
    idle_until_by_uid: dict[int, float] = {}

    async def guarded(acct: _ProtectedAccount) -> None:
        async with sem:
            await asyncio.wait_for(
                _check_user(sessions, acct, has_open_by_uid, idle_until_by_uid),
                TICK_TIMEOUT_SECONDS,
            )

    try:
        while True:
            started = monotonic()
            if started >= next_refresh:
                try:
                    accounts = await asyncio.wait_for(_load_protected_accounts(sessions), TICK_TIMEOUT_SECONDS)
                except Exception:
                    logger.exception("Could not load protected users; keeping previous list")
                next_refresh = started + USER_REFRESH_SECONDS
            due = [a for a in accounts if paused_until.get(a.user_id, 0.0) <= started]
            results = await asyncio.gather(*(guarded(a) for a in due), return_exceptions=True)
            for acct, res in zip(due, results, strict=True):
                uid = acct.user_id
                if isinstance(res, RateLimited):
                    paused_until[uid] = monotonic() + res.reset_seconds
                    logger.warning("Delta 429 for user_id=%s; pausing %.1fs", uid, res.reset_seconds)
                elif isinstance(res, HTTPException) and res.status_code in (401, 403, 422):
                    paused_until[uid] = monotonic() + AUTH_ERROR_BACKOFF_SECONDS
                    logger.warning("Delta auth/key issue for user_id=%s (%s); pausing %.0fs", uid, res.detail, AUTH_ERROR_BACKOFF_SECONDS)
                elif isinstance(res, BaseException):
                    paused_until[uid] = monotonic() + ERROR_BACKOFF_SECONDS
                    logger.warning("Protection check failed for user_id=%s: %r", uid, res)
            HEARTBEAT_PATH.touch()
            await asyncio.sleep(max(0.0, interval - (monotonic() - started)))
    finally:
        await stop_ws_market_feed()
        await close_shared_http_client()
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    asyncio.run(run_forever())
