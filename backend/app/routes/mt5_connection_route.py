"""Account-owned MT5 connections and narrowly scoped connector protocol."""

import asyncio
import hashlib
import json
import secrets
import tempfile
import time
from pathlib import Path
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert

from app.core.config import settings
from app.core.security import Account, Token, authorize_workspace
from app.db.dependencies import Database
from app.models.mt5_models import Mt5Algo, Mt5Connection, Mt5Intent, Mt5MarketBar
from app.mt5_research.algo import evaluate_market
from app.mt5_research.catalog import SECONDS, canonical, digest, publish, write_bars
from app.schemas.mt5_connection_schemas import (
    AgentError,
    ConnectionCreate,
    MarketReport,
    Symbol,
    Timeframe,
)
from app.services.delta_credentials import decrypt_secret, encrypt_secret


class PrivateValidationRoute(APIRoute):
    """Do not reflect submitted account passwords in validation responses."""

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def safe_handler(request: Request):
            try:
                return await handler(request)
            except RequestValidationError:
                raise HTTPException(
                    422, "Invalid MT5 connection or market data fields"
                ) from None

        return safe_handler


router = APIRouter(
    prefix="/mt5/connections",
    dependencies=[Depends(authorize_workspace)],
    route_class=PrivateValidationRoute,
)
agent_router = APIRouter(prefix="/mt5/agent", route_class=PrivateValidationRoute)


def enabled():
    if not settings.mt5_enabled or not settings.mt5_connections_enabled:
        raise HTTPException(503, "MT5 account connections are disabled")


def owner_id(account):
    return account.id if account is not None else None


def owned_query(account):
    return select(Mt5Connection).where(Mt5Connection.user_id == owner_id(account))


async def owned(connection_id, db, account, *, lock=False):
    query = owned_query(account).where(Mt5Connection.id == str(connection_id))
    if lock:
        query = query.with_for_update()
    row = await db.scalar(query)
    if row is None:
        raise HTTPException(404, "MT5 connection unavailable")
    return row


def summary(row):
    now = int(time.time())
    state = row.status
    if not row.enabled:
        state = "disconnected"
    elif row.last_seen is not None and now - row.last_seen > 60:
        state = "offline"
    return {
        "id": row.id,
        "broker": row.broker,
        "server": row.server,
        "username_hint": row.login_hint,
        "symbols": row.symbols,
        "timeframe": row.timeframe,
        "history_days": row.history_days,
        "status": state,
        "last_seen": row.last_seen,
        "error_code": row.error_code,
        "paired": row.token_hash is not None,
        "credential_configured": row.credentials_encrypted is not None,
        "market": row.market,
        "created_at": row.created_at,
    }


def token_digest(token):
    return hashlib.sha256(token.encode()).hexdigest()


async def agent_connection(token, db, *, lock=False):
    enabled()
    if not token.startswith("mt5_") or len(token) > 100:
        raise HTTPException(401, "Invalid connector token")
    query = select(Mt5Connection).where(
        Mt5Connection.token_hash == token_digest(token), Mt5Connection.enabled.is_(True)
    )
    if lock:
        query = query.with_for_update()
    row = await db.scalar(query)
    if row is None or not row.credentials_encrypted:
        raise HTTPException(401, "Invalid or revoked connector token")
    return row


@router.get("/status")
async def status(account: Account):
    return {"enabled": settings.mt5_enabled and settings.mt5_connections_enabled}


@router.get("")
async def list_connections(account: Account, db: Database):
    enabled()
    rows = (
        await db.scalars(
            owned_query(account).order_by(Mt5Connection.created_at.desc()).limit(16)
        )
    ).all()
    return [summary(row) for row in rows]


class BrokerConnectionCreate(ConnectionCreate):
    # Omitted for sign-in. Older clients may still request initial instruments.
    symbols: list[Symbol] = Field(default_factory=list, min_length=1, max_length=5)


class MarketDataSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbols: list[Symbol] = Field(min_length=1, max_length=5)
    timeframe: Timeframe
    history_days: int = Field(ge=1, le=90)


def history_start(now, payload):
    seconds = SECONDS[payload.timeframe]
    return ((now - payload.history_days * 86400) // seconds) * seconds


@router.post("", status_code=201)
async def create_connection(
    payload: BrokerConnectionCreate, account: Account, db: Database
):
    enabled()
    login = payload.username.get_secret_value().strip()
    password = payload.password.get_secret_value()
    if (
        not login.isascii()
        or not login.isdigit()
        or len(login) > 19
        or not 0 < int(login) <= 2**63 - 1
    ):
        raise HTTPException(422, "Enter a numeric MT5 account username")
    if not password or len(password) > 256:
        raise HTTPException(422, "Enter a valid MT5 password")
    count = await db.scalar(
        select(func.count())
        .select_from(Mt5Connection)
        .where(Mt5Connection.user_id == owner_id(account))
    )
    if count >= 16:
        raise HTTPException(429, "Connection limit reached (16)")
    now = int(time.time())
    start = history_start(now, payload)
    row = Mt5Connection(
        id=str(uuid4()),
        user_id=owner_id(account),
        broker=payload.broker,
        server=payload.server,
        login_hint="••••" + login[-4:],
        credentials_encrypted=encrypt_secret(json.dumps([int(login), password])),
        token_hash=None,
        enabled=True,
        symbols=payload.symbols,
        timeframe=payload.timeframe,
        history_days=payload.history_days,
        cursor=dict.fromkeys(payload.symbols, start),
        market={},
        status="awaiting_connector",
        created_at=now,
    )
    db.add(row)
    await db.flush()
    return summary(row)


@router.put("/{connection_id}/market-data")
async def configure_market_data(
    connection_id: UUID, payload: MarketDataSettings, account: Account, db: Database
):
    enabled()
    row = await owned(connection_id, db, account, lock=True)
    if not row.enabled or not row.credentials_encrypted:
        raise HTTPException(409, "Connect the broker account first")
    if len(set(payload.symbols)) != len(payload.symbols):
        raise HTTPException(422, "Select distinct exact symbols")

    # Strategy signals depend on the current bar series, even for paused algos.
    reset = row.timeframe != payload.timeframe or row.history_days != payload.history_days
    used = set(
        await db.scalars(select(Mt5Algo.symbol).where(Mt5Algo.connection_id == row.id))
    )
    if used and (reset or used.difference(payload.symbols)):
        raise HTTPException(
            409, "Keep the timeframe, history and symbols used by saved strategies."
        )
    start = history_start(int(time.time()), payload)
    row.cursor = {
        symbol: start if reset else row.cursor.get(symbol, start)
        for symbol in payload.symbols
    }
    row.market = {
        symbol: value for symbol, value in row.market.items()
        if not reset and symbol in payload.symbols
    }
    row.symbols = payload.symbols
    row.timeframe = payload.timeframe
    row.history_days = payload.history_days
    await db.flush()
    return summary(row)


@router.post("/{connection_id}/pair")
async def pair(connection_id: UUID, account: Account, db: Database, response: Response):
    enabled()
    row = await owned(connection_id, db, account, lock=True)
    if not row.credentials_encrypted:
        raise HTTPException(
            409, "Connection credentials have been revoked; add a new account"
        )
    token = "mt5_" + secrets.token_urlsafe(32)
    row.token_hash = token_digest(token)
    row.enabled = True
    row.status = "awaiting_connector"
    row.last_seen = None
    row.error_code = None
    response.headers["Cache-Control"] = "no-store"
    return {"token": token, "connection_id": row.id}


@router.post("/{connection_id}/disconnect")
async def disconnect(connection_id: UUID, account: Account, db: Database):
    enabled()
    row = await owned(connection_id, db, account, lock=True)
    algos = (
        await db.scalars(
            select(Mt5Algo).where(Mt5Algo.connection_id == row.id).with_for_update()
        )
    ).all()
    if any(
        algo.active
        or algo.position
        or (algo.mode == "live" and algo.reconcile_state not in ("flat", "unknown"))
        for algo in algos
    ):
        raise HTTPException(
            409,
            "Pause algos and close or reconcile their positions before disconnecting",
        )
    if await db.scalar(
        select(Mt5Intent.id)
        .join(Mt5Algo)
        .where(
            Mt5Algo.connection_id == row.id, Mt5Intent.status.in_(("queued", "claimed"))
        )
        .limit(1)
    ):
        raise HTTPException(
            409, "Resolve outstanding execution intents before disconnecting"
        )
    if any(
        algo.mode == "live" and algo.reconcile_state == "unknown" for algo in algos
    ) and await db.scalar(
        select(Mt5Intent.id)
        .join(Mt5Algo)
        .where(
            Mt5Algo.connection_id == row.id, Mt5Intent.status.in_(("done", "ambiguous"))
        )
        .limit(1)
    ):
        raise HTTPException(
            409, "Reconcile executed broker positions before disconnecting"
        )
    row.enabled = False
    row.token_hash = None
    row.credentials_encrypted = None
    row.status = "disconnected"
    return summary(row)


@router.get("/{connection_id}/coverage")
async def stored_coverage(connection_id: UUID, account: Account, db: Database):
    enabled()
    row = await owned(connection_id, db, account)
    counts = (
        await db.execute(
            select(
                Mt5MarketBar.symbol,
                func.count(),
                func.min(Mt5MarketBar.time),
                func.max(Mt5MarketBar.time),
            )
            .where(
                Mt5MarketBar.connection_id == row.id,
                Mt5MarketBar.timeframe == row.timeframe,
                Mt5MarketBar.symbol.in_(row.symbols),
            )
            .group_by(Mt5MarketBar.symbol)
        )
    ).all()
    return [
        {"symbol": symbol, "count": count, "first": first, "last": last}
        for symbol, count, first, last in counts
    ]


@agent_router.get("/connection")
async def connector_config(token: Token, db: Database, response: Response):
    row = await agent_connection(token, db)
    try:
        login, password = json.loads(decrypt_secret(row.credentials_encrypted))
    except (InvalidToken, ValueError, TypeError):
        raise HTTPException(409, "MT5 credentials need re-entry") from None
    now = int(time.time())
    seconds = SECONDS[row.timeframe]
    closed_end = now // seconds * seconds
    jobs = []
    for symbol in row.symbols:
        start = max(0, row.cursor[symbol] - 2 * seconds)
        end = min(closed_end, start + 2000 * seconds)
        jobs.append({"symbol": symbol, "start": start, "end": max(start, end)})
    response.headers["Cache-Control"] = "no-store"
    return {
        "id": row.id,
        "broker": row.broker,
        "server": row.server,
        "login": login,
        "password": password,
        "timeframe": row.timeframe,
        "jobs": jobs,
    }


@agent_router.post("/connected")
async def connected(token: Token, db: Database):
    """Confirm terminal identity when there are no quote jobs to report yet."""
    row = await agent_connection(token, db, lock=True)
    if not row.symbols:
        row.status = "connected"
        row.error_code = None
        row.last_seen = int(time.time())
    return {"status": "ok"}


@agent_router.post("/error")
async def connector_error(payload: AgentError, token: Token, db: Database):
    row = await agent_connection(token, db, lock=True)
    row.status = "error"
    row.error_code = payload.code
    row.last_seen = int(time.time())
    return {"status": "recorded"}


@agent_router.post("/report")
async def report_market(payload: MarketReport, token: Token, db: Database):
    row = await agent_connection(token, db, lock=True)
    if (
        payload.symbol not in row.symbols
        or payload.spec.symbol != payload.symbol
        or payload.timeframe != row.timeframe
    ):
        raise HTTPException(
            422, "Connector report does not match the configured instrument"
        )
    now = int(time.time())
    seconds = SECONDS[row.timeframe]
    cursor = row.cursor[payload.symbol]
    if payload.quote and payload.quote.time_msc > (now + 60) * 1000:
        raise HTTPException(422, "Quote timestamp is in the future")
    if payload.start is not None or payload.end is not None or payload.bars:
        if (
            payload.history_error
            or payload.start is None
            or payload.end is None
            or payload.start >= payload.end
            or payload.end > now
            or payload.end - payload.start > 2000 * seconds
            or payload.start > cursor
            or payload.start < row.created_at - (row.history_days + 1) * 86400
        ):
            raise HTTPException(422, "Invalid historical candle range")
        stamps = [bar.time for bar in payload.bars]
        if stamps != sorted(set(stamps)) or any(
            t < payload.start or t + seconds > payload.end for t in stamps
        ):
            raise HTTPException(422, "Invalid candle timestamps or open candle")
        if payload.bars:
            rows = [
                dict(
                    connection_id=row.id,
                    symbol=payload.symbol,
                    timeframe=row.timeframe,
                    **bar.model_dump(),
                )
                for bar in payload.bars
            ]
            insert = sqlite_insert if db.bind.dialect.name == "sqlite" else pg_insert
            # A bounded batch updates corrections at the same account/symbol/timeframe/open time.
            for offset in range(0, len(rows), 500):
                stmt = insert(Mt5MarketBar).values(rows[offset : offset + 500])
                stmt = stmt.on_conflict_do_update(
                    index_elements=["connection_id", "symbol", "timeframe", "time"],
                    set_={
                        key: getattr(stmt.excluded, key)
                        for key in (
                            "open",
                            "high",
                            "low",
                            "close",
                            "tick_volume",
                            "spread",
                            "real_volume",
                        )
                    },
                )
                await db.execute(stmt)
        row.cursor = {**row.cursor, payload.symbol: max(cursor, payload.end)}
    market = dict(row.market)
    previous = market.get(payload.symbol, {})
    prior_quote = previous.get("quote")
    quote = payload.quote.model_dump() if payload.quote else None
    if prior_quote and (not quote or prior_quote["time_msc"] > quote["time_msc"]):
        quote = prior_quote
    market[payload.symbol] = {
        "spec": payload.spec.model_dump(),
        "quote": quote,
        "received_at": now,
        "history_error": payload.history_error,
        "stored_through": row.cursor[payload.symbol],
    }
    row.market = market
    row.status = "connected"
    row.error_code = "history_unavailable" if payload.history_error else None
    row.last_seen = now
    await evaluate_market(db, row, payload.symbol, now)
    return {"accepted_bars": len(payload.bars), "status": "connected"}


def publish_market_snapshot(rows, row_id, owner, broker, server, timeframe, spec):
    seconds = SECONDS[timeframe]
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        write_bars(folder / "bars.parquet", rows)
        checksum = digest(folder / "bars.parquet")
        dataset_id = str(
            uuid5(NAMESPACE_URL, canonical([row_id, timeframe, checksum, spec]))
        )
        manifest = {
            "schema_version": 1,
            "dataset_id": dataset_id,
            "source": "mt5",
            "broker": broker,
            "server_alias": server,
            "timeframe": timeframe,
            "start": rows[0][0],
            "end": rows[-1][0] + seconds,
            "spec": spec,
            "sha256": checksum,
            "exported_at_utc": spec["captured_at"],
        }
        (folder / "manifest.json").write_text(canonical(manifest))
        return publish(folder, settings.mt5_live_data_dir, owner)


snapshot_router = APIRouter(prefix="/mt5/connections", dependencies=[Depends(authorize_workspace)])


@snapshot_router.post("/{connection_id}/snapshot", status_code=201)
async def snapshot(
    connection_id: UUID,
    account: Account,
    db: Database,
    symbol: str = Query(max_length=32),
):
    enabled()
    row = await owned(connection_id, db, account)
    if symbol not in row.symbols or symbol not in row.market:
        raise HTTPException(
            422, "Instrument data or contract specification is unavailable"
        )
    query = (
        select(
            Mt5MarketBar.time,
            Mt5MarketBar.open,
            Mt5MarketBar.high,
            Mt5MarketBar.low,
            Mt5MarketBar.close,
            Mt5MarketBar.tick_volume,
            Mt5MarketBar.spread,
            Mt5MarketBar.real_volume,
        )
        .where(
            Mt5MarketBar.connection_id == row.id,
            Mt5MarketBar.symbol == symbol,
            Mt5MarketBar.timeframe == row.timeframe,
        )
        .order_by(Mt5MarketBar.time.desc())
        .limit(settings.mt5_max_bars)
    )
    rows = [tuple(bar) for bar in reversed((await db.execute(query)).all())]
    if not rows:
        raise HTTPException(422, "No closed bars have been stored for this instrument")
    try:
        manifest = await asyncio.to_thread(
            publish_market_snapshot,
            rows,
            row.id,
            owner_id(account),
            row.broker,
            row.server,
            row.timeframe,
            row.market[symbol]["spec"],
        )
    except (ValueError, OSError):
        raise HTTPException(
            422, "Stored bars could not be published as a research snapshot"
        ) from None
    return {key: value for key, value in manifest.items() if key != "owner"}
