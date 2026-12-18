"""MT5 strategies, paper execution, and one-time native execution claims."""

import secrets
import time
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import func, select

from app.core.config import settings
from app.core.security import Account, Token, authorize_workspace
from app.db.dependencies import Database
from app.models.mt5_models import (
    Mt5Algo,
    Mt5AlgoEvent,
    Mt5Connection,
    Mt5Intent,
    Mt5MarketBar,
)
from app.mt5_research.algo import (
    event,
    fresh_quote,
    paper_exit,
    pending,
    queue_intent,
    summarize,
)
from app.routes.mt5_connection_route import (
    PrivateValidationRoute,
    agent_connection,
    enabled,
    owned,
    owner_id,
    token_digest,
)
from app.schemas.mt5_algo_schemas import (
    AlgoCreate,
    Confirmation,
    IntentResult,
    Reconcile,
)

router = APIRouter(
    prefix="/mt5/algos",
    dependencies=[Depends(authorize_workspace)],
    route_class=PrivateValidationRoute,
)
agent_router = APIRouter(prefix="/mt5/agent", route_class=PrivateValidationRoute)


def scoped(account):
    return (
        select(Mt5Algo)
        .join(Mt5Connection)
        .where(Mt5Connection.user_id == owner_id(account))
    )


async def owned_algo(algo_id, db, account):
    algo = await db.scalar(
        scoped(account).where(Mt5Algo.id == str(algo_id)).with_for_update(of=Mt5Algo)
    )
    if not algo:
        raise HTTPException(404, "MT5 algo unavailable")
    return algo


def live_enabled():
    if not settings.mt5_live_execution_enabled:
        raise HTTPException(
            503, "Live MT5 execution is disabled by the server operator"
        )


@router.get("/status")
def status(account: Account):
    return {
        "enabled": settings.mt5_enabled and settings.mt5_connections_enabled,
        "live_enabled": settings.mt5_enabled
        and settings.mt5_connections_enabled
        and settings.mt5_live_execution_enabled,
    }


@router.get("")
async def list_algos(account: Account, db: Database):
    enabled()
    rows = (
        await db.scalars(scoped(account).order_by(Mt5Algo.created_at.desc()).limit(100))
    ).all()
    return [summarize(algo) for algo in rows]


@router.post("", status_code=201)
async def create_algo(payload: AlgoCreate, account: Account, db: Database):
    enabled()
    connection = await owned(payload.connection_id, db, account, lock=True)
    if not connection.enabled or payload.symbol not in connection.symbols:
        raise HTTPException(422, "Choose a connected exact MT5 symbol")
    existing = await db.scalar(
        select(Mt5Algo.id)
        .where(
            Mt5Algo.connection_id == connection.id,
            Mt5Algo.symbol == payload.symbol,
            Mt5Algo.mode == payload.mode,
        )
        .limit(1)
    )
    if existing:
        raise HTTPException(
            409, "Only one algo per account, symbol and execution mode is supported"
        )
    config = payload.model_dump(
        mode="json", exclude={"connection_id", "name", "symbol", "mode"}
    )
    algo = Mt5Algo(
        id=str(uuid4()),
        connection_id=connection.id,
        symbol=payload.symbol,
        name=payload.name,
        mode=payload.mode,
        magic=secrets.randbelow(2**31 - 1_000_001) + 1_000_000,
        config=config,
        active=False,
        paper_cash=str(payload.paper_balance),
        created_at=int(time.time()),
        reconcile_state="unknown",
    )
    db.add(algo)
    await db.flush()
    return summarize(algo)


@router.post("/pause-all")
async def pause_all(account: Account, db: Database):
    enabled()
    algos = (await db.scalars(scoped(account).with_for_update(of=Mt5Algo))).all()
    now = int(time.time())
    for algo in algos:
        algo.active = False
        intents = (
            await db.scalars(
                select(Mt5Intent)
                .where(Mt5Intent.algo_id == algo.id, Mt5Intent.status == "queued")
                .with_for_update()
            )
        ).all()
        for intent in intents:
            intent.status = "expired"
        event(db, algo, "paused", {"reason": "pause_all"}, now)
    return {"paused": len(algos)}


@router.post("/{algo_id}/activate")
async def activate(
    algo_id: UUID, payload: Confirmation, account: Account, db: Database
):
    enabled()
    algo = await owned_algo(algo_id, db, account)
    connection = await db.get(Mt5Connection, algo.connection_id)
    now = int(time.time())
    if (
        not connection.enabled
        or connection.status != "connected"
        or not connection.last_seen
        or now - connection.last_seen > 60
    ):
        raise HTTPException(409, "Pair a connected Windows terminal first")
    if not fresh_quote(connection.market.get(algo.symbol, {}), now):
        raise HTTPException(409, "A fresh broker quote is required")
    if algo.mode == "live":
        live_enabled()
        if payload.confirmation != "ENABLE MT5 LIVE":
            raise HTTPException(
                422, "Type ENABLE MT5 LIVE to activate actual broker order execution"
            )
        if (
            algo.reconcile_state != "flat"
            or algo.position
            or not algo.reconciled_at
            or now - algo.reconciled_at > 30
        ):
            raise HTTPException(
                409,
                "The local live-enabled connector must reconcile a flat broker position first",
            )
        if await pending(db, algo, now) or algo.error_code == "execution_uncertain":
            raise HTTPException(
                409,
                "Resolve the outstanding or uncertain broker execution before activation",
            )
    algo.last_bar = await db.scalar(
        select(func.max(Mt5MarketBar.time)).where(
            Mt5MarketBar.connection_id == connection.id,
            Mt5MarketBar.symbol == algo.symbol,
            Mt5MarketBar.timeframe == connection.timeframe,
        )
    )
    algo.active = True
    algo.error_code = None
    event(db, algo, "activated", {"mode": algo.mode}, now)
    return summarize(algo)


@router.post("/{algo_id}/pause")
async def pause(algo_id: UUID, account: Account, db: Database):
    enabled()
    algo = await owned_algo(algo_id, db, account)
    algo.active = False
    intents = (
        await db.scalars(
            select(Mt5Intent)
            .where(Mt5Intent.algo_id == algo.id, Mt5Intent.status == "queued")
            .with_for_update()
        )
    ).all()
    for intent in intents:
        intent.status = "expired"
    event(db, algo, "paused", {}, int(time.time()))
    return summarize(algo)


@router.post("/{algo_id}/close")
async def close_position(
    algo_id: UUID, payload: Confirmation, account: Account, db: Database
):
    enabled()
    algo = await owned_algo(algo_id, db, account)
    connection = await db.get(Mt5Connection, algo.connection_id)
    now = int(time.time())
    if not algo.position:
        raise HTTPException(409, "No reconciled position to close")
    if algo.mode == "paper":
        market = connection.market.get(algo.symbol, {})
        quote = fresh_quote(market, now)
        if not quote:
            raise HTTPException(
                409, "A fresh broker quote is required to close the simulated position"
            )
        paper_exit(db, algo, quote, market["spec"], "manual", now)
        algo.active = False
    else:
        live_enabled()
        if payload.confirmation != "CLOSE MT5 POSITION":
            raise HTTPException(
                422, "Type CLOSE MT5 POSITION to request a broker close"
            )
        if (
            algo.reconcile_state != "owned"
            or not algo.reconciled_at
            or now - algo.reconciled_at > 30
            or await pending(db, algo, now)
        ):
            raise HTTPException(
                409, "Position must be reconciled with no outstanding execution"
            )
        algo.active = False
        if not await queue_intent(db, algo, "close", now, now, manual=True):
            raise HTTPException(409, "Execution already outstanding")
    return summarize(algo)


@router.post("/{algo_id}/acknowledge")
async def acknowledge(
    algo_id: UUID, payload: Confirmation, account: Account, db: Database
):
    enabled()
    algo = await owned_algo(algo_id, db, account)
    now = int(time.time())
    if (
        algo.mode != "live"
        or payload.confirmation != "ACKNOWLEDGE MT5 EXECUTION"
        or algo.active
        or algo.reconcile_state not in ("flat", "owned")
        or not algo.reconciled_at
        or now - algo.reconciled_at > 30
        or await pending(db, algo, now)
    ):
        raise HTTPException(
            409,
            "Reconcile the actual broker position and review execution before acknowledging",
        )
    algo.error_code = None
    event(db, algo, "execution_acknowledged", {}, now)
    return summarize(algo)


@router.get("/{algo_id}/events")
async def events(algo_id: UUID, account: Account, db: Database):
    enabled()
    algo = await owned_algo(algo_id, db, account)
    rows = (
        await db.scalars(
            select(Mt5AlgoEvent)
            .where(Mt5AlgoEvent.algo_id == algo.id)
            .order_by(Mt5AlgoEvent.id.desc())
            .limit(100)
        )
    ).all()
    return [
        {"id": row.id, "time": row.time, "kind": row.kind, "payload": row.payload}
        for row in rows
    ]


async def agent_algo(algo_id, token, db):
    connection = await agent_connection(token, db, lock=True)
    algo = await db.scalar(
        select(Mt5Algo)
        .where(
            Mt5Algo.id == str(algo_id),
            Mt5Algo.connection_id == connection.id,
            Mt5Algo.mode == "live",
        )
        .with_for_update()
    )
    if not algo:
        raise HTTPException(404, "Connector algo unavailable")
    return algo


async def agent_intent(intent_id, token, db):
    connection = await agent_connection(token, db, lock=True)
    algo = await db.scalar(
        select(Mt5Algo)
        .join(Mt5Intent)
        .where(
            Mt5Intent.id == str(intent_id),
            Mt5Algo.connection_id == connection.id,
            Mt5Algo.mode == "live",
        )
        .with_for_update(of=Mt5Algo)
    )
    if algo is None:
        raise HTTPException(404, "Execution intent unavailable")
    intent = await db.scalar(
        select(Mt5Intent).where(Mt5Intent.id == str(intent_id)).with_for_update()
    )
    return algo, intent


@agent_router.get("/trading")
async def trading(token: Token, db: Database):
    connection = await agent_connection(token, db)
    if not settings.mt5_live_execution_enabled:
        return {"enabled": False, "algos": []}
    algos = (
        await db.scalars(
            select(Mt5Algo)
            .where(Mt5Algo.connection_id == connection.id, Mt5Algo.mode == "live")
            .limit(16)
        )
    ).all()
    return {
        "enabled": True,
        "algos": [{"id": a.id, "symbol": a.symbol, "magic": a.magic} for a in algos],
    }


@agent_router.post("/algos/{algo_id}/reconcile")
async def reconcile(algo_id: UUID, payload: Reconcile, token: Token, db: Database):
    live_enabled()
    algo = await agent_algo(algo_id, token, db)
    now = int(time.time())
    intent = await pending(db, algo, now)
    previous = algo.position
    # An owned broker position may disappear due to broker-side SL/TP or manual close.
    algo.reconcile_state = payload.state
    algo.reconciled_at = now
    algo.position = payload.position.model_dump() if payload.position else None
    if payload.state in ("conflict", "unavailable"):
        algo.active = False
        algo.error_code = "broker_position_conflict"
        if intent and intent.status == "queued":
            intent.status = "expired"
    if previous != algo.position:
        event(
            db,
            algo,
            "broker_position_reconciled",
            {"state": payload.state, "position": algo.position},
            now,
        )
    if intent and intent.status == "queued" and (algo.active or intent.manual):
        if (intent.action == "close" and payload.state == "owned") or (
            intent.action != "close" and payload.state == "flat"
        ):
            return {"intent_id": intent.id}
        intent.status = "expired"
    return {"intent_id": None}


@agent_router.post("/intents/{intent_id}/claim")
async def claim(intent_id: UUID, token: Token, db: Database, response: Response):
    live_enabled()
    algo, intent = await agent_intent(intent_id, token, db)
    now = int(time.time())
    required = "owned" if intent.action == "close" else "flat"
    if (
        intent.status != "queued"
        or intent.expires_at < now
        or not (algo.active or intent.manual)
        or algo.reconcile_state != required
        or not algo.reconciled_at
        or now - algo.reconciled_at > 20
    ):
        raise HTTPException(409, "Execution intent is no longer eligible")
    receipt = secrets.token_urlsafe(32)
    intent.status = "claimed"
    intent.claimed_at = now
    intent.claim_hash = token_digest(receipt)
    response.headers["Cache-Control"] = "no-store"
    return {
        "id": intent.id,
        "action": intent.action,
        "receipt": receipt,
        "expires_at": intent.expires_at,
        "algo_id": algo.id,
        "symbol": algo.symbol,
        "magic": algo.magic,
        "config": algo.config,
        "expected_position": algo.position,
    }


@agent_router.post("/intents/{intent_id}/result")
async def execution_result(
    intent_id: UUID, payload: IntentResult, token: Token, db: Database
):
    # Accept an in-flight result even if execution was disabled after claim.
    algo, intent = await agent_intent(intent_id, token, db)
    if not intent.claim_hash or not secrets.compare_digest(
        intent.claim_hash, token_digest(payload.receipt)
    ):
        raise HTTPException(403, "Invalid execution receipt")
    if intent.status in ("done", "rejected", "ambiguous"):
        return {"status": intent.status}
    if intent.status != "claimed":
        raise HTTPException(409, "Execution intent is not claimed")
    intent.status = payload.status
    intent.result = payload.model_dump(exclude={"receipt"})
    # Require a new real position reconciliation after execution, irrespective of the outcome.
    algo.reconcile_state = "unknown"
    algo.reconciled_at = None
    if payload.status != "done":
        algo.active = False
        algo.error_code = (
            "execution_uncertain" if payload.status == "ambiguous" else payload.reason
        )
    event(
        db,
        algo,
        "broker_execution",
        {"intent_id": intent.id, "action": intent.action, **intent.result},
        int(time.time()),
    )
    return {"status": intent.status}
