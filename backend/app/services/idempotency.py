"""Run a client submission at most once per Idempotency-Key.

The key is committed before the exchange is called. A repeat replays the saved result. If the first outcome was
never confirmed, a repeat is refused instead of re-sent, because the order may be live on the exchange.
"""

import json
import logging
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Annotated

from fastapi import Header, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError

from app.db.database import sessions
from app.models.idempotency_models import IdempotencyKey
from app.services.portfolio_services import owner_key_for

logger = logging.getLogger(__name__)

KEY_TTL = timedelta(hours=24)
IdempotencyHeader = Annotated[str | None, Header(alias="Idempotency-Key", min_length=8, max_length=128)]


async def run_once(
    account, key: str | None, action: str, payload: BaseModel, call: Callable[[], Awaitable[dict]], *, protective: bool = False
) -> dict:
    """`protective` submissions (closing a position) still go out when the key store is unavailable."""
    if key is None:
        return await call()
    owner = owner_key_for(account)
    fingerprint = sha256(f"{action}:{payload.model_dump_json()}".encode()).hexdigest()
    mine = (IdempotencyKey.owner_key == owner, IdempotencyKey.key == key)
    try:
        try:
            async with sessions.begin() as db:
                await db.execute(delete(IdempotencyKey).where(
                    IdempotencyKey.owner_key == owner, IdempotencyKey.created_at < datetime.now(UTC) - KEY_TTL))
                db.add(IdempotencyKey(owner_key=owner, key=key, fingerprint=fingerprint))
        except IntegrityError:
            async with sessions() as db:
                row = await db.scalar(select(IdempotencyKey).where(*mine))
            if row is None:
                raise HTTPException(409, "This request is already being handled. Check your orders before trying again.") from None
            if row.fingerprint != fingerprint:
                raise HTTPException(409, "This Idempotency-Key was already used for a different request.") from None
            if row.response_json is None:
                raise HTTPException(
                    409, "The first submission has no confirmed outcome. Check orders and positions on Delta before trying again."
                ) from None
            return json.loads(row.response_json)
    except (SQLAlchemyError, OSError):
        if not protective:
            raise
        logger.warning("Idempotency store unavailable; sending protective %s without it", action, exc_info=True)
        return await call()

    try:
        result = await call()
    except HTTPException as exc:
        if exc.status_code < 500:  # a definite refusal: nothing was placed, so the same key may be tried again
            await _settle(delete(IdempotencyKey).where(*mine))
        raise
    await _settle(update(IdempotencyKey).where(*mine).values(response_json=json.dumps(result, default=str)))
    return result


async def _settle(statement) -> None:
    """The exchange has already answered, so a failure here must never hide that answer."""
    try:
        async with sessions.begin() as db:
            await db.execute(statement)
    except (SQLAlchemyError, OSError):
        logger.exception("Could not record an idempotency result; a repeat will be refused")
