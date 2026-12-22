from datetime import date, datetime, time, timedelta
from typing import Literal

from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import desc, select

from app.core.security import Account
from app.db.database import LOCK_ALGO, try_xact_lock
from app.db.dependencies import Database
from app.delta_neutral.engine import IST, STRATEGY, resolve_expiry
from app.delta_neutral.service import replay
from app.models.algo_models import AlgoStrategy, AlgoTradeCycle
from app.services.algo_engine import serialize_algo, serialize_cycle
from app.services.portfolio_services import owner_key_for, require_delta_client
from app.services.trading_permissions import LIVE, permission_for

research = APIRouter(prefix="/delta-neutral")
trading = APIRouter(prefix="/delta-neutral")


class RiskSettings(BaseModel):
    combined_stop_loss_usd: float = Field(gt=0, le=100000)
    combined_sl_unit: Literal["usd", "percent"] = "usd"
    combined_take_profit_usd: float = Field(default=0, ge=0, le=100000)
    combined_tp_unit: Literal["percent"] = "percent"


class BacktestOptions(RiskSettings):
    expiry_mode: Literal["daily", "next_day", "weekly", "next_weekly"] = "daily"
    target_delta: float = Field(default=0.25, gt=0.05, le=0.50)
    max_delta_diff: float = Field(default=0.03, gt=0.0, le=0.20)
    roll_ratio: float = Field(default=3.0, ge=1.2, le=10.0)


class Settings(RiskSettings):
    name: str = Field(min_length=1, max_length=120)
    symbol: Literal["BTC", "XAUT"]
    entry_time_ist: str = Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
    lots_per_leg: int = Field(ge=1, le=10000)
    execution_mode: Literal["paper", "live"] = "paper"
    confirmation: str = ""


class Snapshot(BaseModel):
    at: datetime
    tickers: list[dict] = Field(max_length=500)
    settlement_spot: float | None = Field(default=None, gt=0)

    @field_validator("at")
    @classmethod
    def timezone_required(cls, value):
        if value.tzinfo is None:
            raise ValueError("Snapshot time requires timezone")
        return value


class ReplayRequest(BacktestOptions):
    symbol: Literal["BTC", "XAUT"]
    lots_per_leg: int = Field(ge=1, le=10000)
    snapshots: list[Snapshot] = Field(min_length=1, max_length=2000)


@research.post("/backtest")
async def backtest(payload: ReplayRequest, account: Account, prefer: str = Header("")):
    if any(a.at >= b.at for a, b in zip(payload.snapshots, payload.snapshots[1:])):
        raise HTTPException(422, "Snapshots must be strictly chronological.")
    if prefer == "respond-async":
        from app.delta_neutral import jobs
        return jobs.start(owner_key_for(account), payload)
    return replay(payload.snapshots, payload.symbol, payload.lots_per_leg, payload.combined_stop_loss_usd,
                  target=payload.combined_take_profit_usd, stop_unit=payload.combined_sl_unit,
                  target_unit=payload.combined_tp_unit, expiry_mode=payload.expiry_mode,
                  target_delta=payload.target_delta, max_delta_diff=payload.max_delta_diff,
                  roll_ratio=payload.roll_ratio)




class DateReplay(BacktestOptions):
    symbol: Literal["BTC", "XAUT"]
    lots_per_leg: int = Field(ge=1, le=10000)
    start_date: date
    end_date: date
    entry_time_ist: time


@research.post("/historical")
async def historical(payload: DateReplay, account: Account, prefer: str = Header("")):
    from app.delta_neutral import jobs
    from app.delta_neutral.history import historical_range
    if payload.entry_time_ist.tzinfo is not None or payload.start_date > payload.end_date:
        raise HTTPException(422, "Choose an ordered date range and local IST entry time.")
    if resolve_expiry(payload.symbol, datetime.combine(payload.end_date, payload.entry_time_ist, IST), payload.expiry_mode) > datetime.now(IST):
        raise HTTPException(422, "The selected final session has not expired yet.")
    if prefer == "respond-async" or payload.end_date - payload.start_date > timedelta(days=2):
        return jobs.start(owner_key_for(account), payload)
    return await historical_range(payload.symbol, payload.start_date, payload.end_date, payload.entry_time_ist,
                                  payload.lots_per_leg, payload.combined_stop_loss_usd,
                                  target=payload.combined_take_profit_usd, stop_unit=payload.combined_sl_unit,
                                  target_unit=payload.combined_tp_unit, expiry_mode=payload.expiry_mode,
                                  target_delta=payload.target_delta, max_delta_diff=payload.max_delta_diff,
                                  roll_ratio=payload.roll_ratio)


@research.get("/historical/{job_id}")
async def historical_status(job_id: str, account: Account):
    from app.delta_neutral import jobs
    return jobs.get(owner_key_for(account), job_id)


@research.delete("/historical/{job_id}")
async def historical_cancel(job_id: str, account: Account):
    from app.delta_neutral import jobs
    return jobs.cancel(owner_key_for(account), job_id)


@trading.get("")
async def list_strategies(account: Account, db: Database):
    owner = owner_key_for(account)
    algos = (await db.scalars(select(AlgoStrategy).where(
        AlgoStrategy.owner_key == owner, AlgoStrategy.strategy_type == STRATEGY
    ).order_by(desc(AlgoStrategy.id)))).all()
    cycles = (await db.scalars(select(AlgoTradeCycle).where(
        AlgoTradeCycle.owner_key == owner, AlgoTradeCycle.algo_id.in_([a.id for a in algos])
    ).order_by(desc(AlgoTradeCycle.id)).limit(100))).all()
    return {"strategies": [serialize_algo(a) for a in algos], "cycles": [serialize_cycle(c) for c in cycles],
            "live_enabled": await permission_for(account)() == LIVE}


@trading.post("")
async def create(payload: Settings, account: Account, db: Database):
    if payload.execution_mode == "live":
        if await permission_for(account)() != LIVE or payload.confirmation != "ENABLE DELTA NEUTRAL LIVE":
            raise HTTPException(403, "Live permission and explicit confirmation required.")
        require_delta_client(account)
    exit_time = "17:29" if payload.symbol == "BTC" else "21:29"
    overnight = payload.entry_time_ist >= ("17:20" if payload.symbol == "BTC" else "21:20")
    algo = AlgoStrategy(**payload.model_dump(exclude={"confirmation"}), strategy_type=STRATEGY, owner_key=owner_key_for(account),
                        user_id=account.id if account else None, is_active=False, exit_time_ist=exit_time,
                        exit_next_day=overnight, sideways_filter_enabled=False, trailing_sl_enabled=False)
    db.add(algo)
    await db.flush()
    return serialize_algo(algo)


@trading.post("/{algo_id}/active")
async def toggle(algo_id: int, active: bool, account: Account, db: Database, confirmation: str = ""):
    if not await try_xact_lock(db, LOCK_ALGO, algo_id):
        raise HTTPException(409, "Strategy is being evaluated. Retry shortly.")
    algo = await db.scalar(select(AlgoStrategy).where(AlgoStrategy.id == algo_id,
        AlgoStrategy.owner_key == owner_key_for(account), AlgoStrategy.strategy_type == STRATEGY))
    if algo is None:
        raise HTTPException(404, "Strategy not found.")
    if algo.execution_mode == "live" and active:
        if await permission_for(account)() != LIVE or confirmation != "ACTIVATE LIVE":
            raise HTTPException(403, "Account live trading permission and explicit activation required.")
        require_delta_client(account)
        existing = await db.scalar(select(AlgoTradeCycle).where(AlgoTradeCycle.algo_id == algo.id, AlgoTradeCycle.status == "open"))
        if existing and (existing.exit_thresholds or {}).get("pending"):
            raise HTTPException(409, "Unresolved exchange execution requires review.")
    algo.is_active = active
    await db.flush()
    return serialize_algo(algo)


@trading.post("/{algo_id}/acknowledge-flat")
async def acknowledge_flat(algo_id: int, account: Account, db: Database, confirmation: str):
    """After manual exchange reconciliation, archive an uncertain cycle without claiming P&L."""
    if confirmation != "VERIFIED FLAT":
        raise HTTPException(422, "Type VERIFIED FLAT after checking the exchange.")
    if not await try_xact_lock(db, LOCK_ALGO, algo_id):
        raise HTTPException(409, "Strategy is being evaluated.")
    algo = await db.scalar(select(AlgoStrategy).where(AlgoStrategy.id == algo_id,
        AlgoStrategy.owner_key == owner_key_for(account), AlgoStrategy.strategy_type == STRATEGY))
    if not algo:
        raise HTTPException(404, "Strategy not found.")
    cycle = await db.scalar(select(AlgoTradeCycle).where(AlgoTradeCycle.algo_id == algo.id,
        AlgoTradeCycle.status == "open").order_by(desc(AlgoTradeCycle.id)).limit(1))
    if not cycle or cycle.mode != "live":
        raise HTTPException(409, "No open live cycle to reconcile.")
    state = cycle.exit_thresholds or {}
    if not state.get("pending") and algo.last_status not in ("position_mismatch", "settlement_data_required"):
        raise HTTPException(409, "Cycle does not require reconciliation.")
    client = require_delta_client(account)
    from app.services.portfolio_services import _enrich_positions
    positions = _enrich_positions(await client.margined_positions(), {})
    symbols = {cycle.call_symbol, cycle.put_symbol}
    symbols.update(leg["symbol"] for leg in state.get("delta_neutral", {}).get("legs", {}).values())
    symbols.update(action["symbol"] for action in state.get("pending", []))
    if any(p["symbol"] in symbols for p in positions):
        raise HTTPException(409, "A related position remains open on the exchange.")
    pending_ids = {str(action["product_id"]) for action in state.get("pending", [])}
    if any(str(order.get("product_id")) in pending_ids or order.get("product_symbol") in symbols for order in await client.open_orders()):
        raise HTTPException(409, "A related order remains open on the exchange.")
    cycle.status = "unreconciled"
    cycle.close_reason = "Exchange confirmed flat; actual execution P&L requires manual reconciliation."
    algo.is_active = False
    algo.last_entered_date_ist = datetime.now(IST).date().isoformat()
    algo.last_status = "reconciled_flat"
    algo.last_message = cycle.close_reason
    await db.flush()
    return serialize_cycle(cycle)

router = APIRouter()
router.include_router(research)
router.include_router(trading)
