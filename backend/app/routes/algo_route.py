from json import dumps
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import desc, select

from app.core.security import Account
from app.db.dependencies import Database
from app.models.algo_models import AlgoExecutionLog, AlgoStrategy, AlgoTradeCycle
from app.schemas.algo_schemas import AlgoStrategyPayload
from app.services.algo_engine import (
    evaluate_algo_cycle,
    serialize_algo,
    serialize_cycle,
)
from app.services.delta_credentials import resolve_user_delta_credentials
from app.services.email_notifications import fire_action_email
from app.services.portfolio_services import owner_key_for

router = APIRouter(prefix="/algos")


async def _get_owned_algo(db, account: Account, algo_id: int) -> AlgoStrategy:
    owner_key = owner_key_for(account)
    algo = await db.scalar(
        select(AlgoStrategy).where(AlgoStrategy.id == algo_id, AlgoStrategy.owner_key == owner_key)
    )
    if algo is None:
        raise HTTPException(404, "Algo strategy not found.")
    return algo


@router.get("")
async def list_algos(account: Account, db: Database):
    owner_key = owner_key_for(account)
    algos = list(
        (
            await db.scalars(
                select(AlgoStrategy)
                .where(AlgoStrategy.owner_key == owner_key)
                .order_by(desc(AlgoStrategy.is_active), desc(AlgoStrategy.updated_at))
            )
        ).all()
    )
    logs = list(
        (
            await db.scalars(
                select(AlgoExecutionLog)
                .where(AlgoExecutionLog.owner_key == owner_key)
                .order_by(desc(AlgoExecutionLog.created_at), desc(AlgoExecutionLog.id))
                .limit(40)
            )
        ).all()
    )
    cycles = list(
        (
            await db.scalars(
                select(AlgoTradeCycle)
                .where(AlgoTradeCycle.owner_key == owner_key)
                .order_by(desc(AlgoTradeCycle.entry_time_utc), desc(AlgoTradeCycle.id))
                .limit(50)
            )
        ).all()
    )
    closed_cycles = [c for c in cycles if c.status == "closed"]
    wins = sum(1 for c in closed_cycles if c.net_pnl_usd > 0)
    losses = sum(1 for c in closed_cycles if c.net_pnl_usd < 0)

    # Per-algo P&L statements and cumulative equity curves
    cycles_by_algo: dict[int, list[AlgoTradeCycle]] = {}
    for c in cycles:
        cycles_by_algo.setdefault(c.algo_id, []).append(c)

    logs_by_algo: dict[int, list[AlgoExecutionLog]] = {}
    for log in logs:
        logs_by_algo.setdefault(log.algo_id, []).append(log)

    serialized_algos = []
    main_chart: list[dict] = []
    running_total = 0.0
    for c in sorted(cycles, key=lambda x: x.entry_time_utc or x.id):
        running_total = round(running_total + (c.net_pnl_usd or 0.0), 2)
        main_chart.append(
            {
                "cycle_id": c.id,
                "algo_id": c.algo_id,
                "algo_name": c.algo_name,
                "time": (c.exit_time_utc or c.entry_time_utc).isoformat() if (c.exit_time_utc or c.entry_time_utc) else "",
                "pnl_usd": round(c.net_pnl_usd or 0.0, 2),
                "cumulative_pnl_usd": running_total,
                "status": c.status,
            }
        )

    for a in algos:
        a_cycles = cycles_by_algo.get(a.id, [])
        a_closed = [c for c in a_cycles if c.status == "closed"]
        a_wins = sum(1 for c in a_closed if c.net_pnl_usd > 0)
        a_losses = sum(1 for c in a_closed if c.net_pnl_usd < 0)
        a_gross = round(sum(c.gross_pnl_usd for c in a_closed), 2)
        a_fees = round(sum(c.fees_usd for c in a_closed), 2)
        a_net = round(sum(c.net_pnl_usd for c in a_closed), 2)
        a_curve = []
        a_cum = 0.0
        for c in sorted(a_cycles, key=lambda x: x.entry_time_utc or x.id):
            a_cum = round(a_cum + (c.net_pnl_usd or 0.0), 2)
            a_curve.append(
                {
                    "cycle_id": c.id,
                    "time": (c.exit_time_utc or c.entry_time_utc).isoformat() if (c.exit_time_utc or c.entry_time_utc) else "",
                    "pnl_usd": round(c.net_pnl_usd or 0.0, 2),
                    "cumulative_pnl_usd": a_cum,
                    "status": c.status,
                }
            )
        # If no cycles yet, fall back to P&L points from execution logs
        if not a_curve:
            for lg in reversed(logs_by_algo.get(a.id, [])):
                if lg.combined_pnl_usd is not None:
                    a_curve.append(
                        {
                            "cycle_id": lg.id,
                            "time": lg.created_at.isoformat() if lg.created_at else "",
                            "pnl_usd": round(lg.combined_pnl_usd, 2),
                            "cumulative_pnl_usd": round(lg.combined_pnl_usd, 2),
                            "status": lg.event_type,
                        }
                    )
        item = serialize_algo(a)
        item["stats"] = {
            "total_cycles": len(a_cycles),
            "closed_cycles": len(a_closed),
            "open_cycles": sum(1 for c in a_cycles if c.status in ("open", "paper")),
            "wins": a_wins,
            "losses": a_losses,
            "win_rate_pct": round((a_wins / (a_wins + a_losses)) * 100.0, 1) if (a_wins + a_losses) else None,
            "gross_pnl_usd": a_gross,
            "fees_usd": a_fees,
            "net_pnl_usd": a_net,
            "best_cycle_usd": round(max((c.net_pnl_usd for c in a_closed), default=0.0), 2) if a_closed else None,
            "worst_cycle_usd": round(min((c.net_pnl_usd for c in a_closed), default=0.0), 2) if a_closed else None,
            "equity_curve": a_curve,
        }
        serialized_algos.append(item)

    return {
        "algos": serialized_algos,
        "cycles": [serialize_cycle(c) for c in cycles],
        "main_chart": main_chart,
        "performance": {
            "total_cycles": len(cycles),
            "closed_cycles": len(closed_cycles),
            "wins": wins,
            "losses": losses,
            "win_rate_pct": round((wins / (wins + losses)) * 100.0, 1) if (wins + losses) else None,
            "total_net_pnl_usd": round(sum(c.net_pnl_usd for c in closed_cycles), 2),
        },
        "logs": [
            {
                "id": log.id,
                "algo_id": log.algo_id,
                "event_type": log.event_type,
                "mode": log.mode,
                "btc_spot_usd": log.btc_spot_usd,
                "combined_pnl_usd": log.combined_pnl_usd,
                "details": log.details,
                "created_at": log.created_at.isoformat() if log.created_at else None,
            }
            for log in logs
        ],
    }


@router.post("", status_code=201)
async def create_algo(payload: AlgoStrategyPayload, account: Account, db: Database):
    owner_key = owner_key_for(account)
    algo = AlgoStrategy(
        owner_key=owner_key,
        user_id=account.id if account is not None else None,
        name=payload.name,
        strategy_type=payload.strategy_type,
        is_active=False,
        execution_mode=payload.execution_mode,
        symbol=payload.symbol,
        expiry_mode=payload.expiry_mode,
        entry_time_ist=payload.entry_time_ist,
        exit_time_ist=payload.exit_time_ist,
        exit_next_day=payload.exit_next_day,
        active_days_json=dumps(payload.active_days),
        lots_per_leg=payload.lots_per_leg,
        leverage=payload.leverage,
        margin_mode=payload.margin_mode,
        sideways_filter_enabled=payload.sideways_filter_enabled,
        max_spot_move_pct=payload.max_spot_move_pct,
        min_combined_premium_usd=payload.min_combined_premium_usd,
        combined_stop_loss_usd=payload.combined_stop_loss_usd,
        combined_sl_unit=payload.combined_sl_unit,
        combined_take_profit_usd=payload.combined_take_profit_usd,
        combined_tp_unit=payload.combined_tp_unit,
        trailing_sl_enabled=payload.trailing_sl_enabled,
        trailing_sl_activate_usd=payload.trailing_sl_activate_usd,
        trailing_activate_unit=payload.trailing_activate_unit,
        trailing_sl_offset_usd=payload.trailing_sl_offset_usd,
        trailing_offset_unit=payload.trailing_offset_unit,
        breakeven_enabled=payload.breakeven_enabled,
        move_sl_to_breakeven_usd=payload.move_sl_to_breakeven_usd,
        breakeven_unit=payload.breakeven_unit,
        breakeven_buffer_usd=payload.breakeven_buffer_usd,
        last_status="saved",
        last_message="Saved. Activate to begin automated execution.",
    )
    db.add(algo)
    await db.flush()
    return serialize_algo(algo)


@router.put("/{algo_id}")
async def update_algo(algo_id: int, payload: AlgoStrategyPayload, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    if payload.execution_mode == "live" and algo.is_active and resolve_user_delta_credentials(account) is None:
        raise HTTPException(400, "Add and activate your Delta Exchange API key before using Live mode.")
    algo.name = payload.name
    algo.strategy_type = payload.strategy_type
    algo.execution_mode = payload.execution_mode
    algo.symbol = payload.symbol
    algo.expiry_mode = payload.expiry_mode
    algo.entry_time_ist = payload.entry_time_ist
    algo.exit_time_ist = payload.exit_time_ist
    algo.exit_next_day = payload.exit_next_day
    algo.active_days_json = dumps(payload.active_days)
    algo.lots_per_leg = payload.lots_per_leg
    algo.leverage = payload.leverage
    algo.margin_mode = payload.margin_mode
    algo.sideways_filter_enabled = payload.sideways_filter_enabled
    algo.max_spot_move_pct = payload.max_spot_move_pct
    algo.min_combined_premium_usd = payload.min_combined_premium_usd
    algo.combined_stop_loss_usd = payload.combined_stop_loss_usd
    algo.combined_sl_unit = payload.combined_sl_unit
    algo.combined_take_profit_usd = payload.combined_take_profit_usd
    algo.combined_tp_unit = payload.combined_tp_unit
    algo.trailing_sl_enabled = payload.trailing_sl_enabled
    algo.trailing_sl_activate_usd = payload.trailing_sl_activate_usd
    algo.trailing_activate_unit = payload.trailing_activate_unit
    algo.trailing_sl_offset_usd = payload.trailing_sl_offset_usd
    algo.trailing_offset_unit = payload.trailing_offset_unit
    algo.breakeven_enabled = payload.breakeven_enabled
    algo.move_sl_to_breakeven_usd = payload.move_sl_to_breakeven_usd
    algo.breakeven_unit = payload.breakeven_unit
    algo.breakeven_buffer_usd = payload.breakeven_buffer_usd
    await db.flush()
    return serialize_algo(algo)


@router.post("/{algo_id}/toggle")
async def toggle_algo(algo_id: int, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    next_active = not algo.is_active
    if next_active and algo.execution_mode == "live" and resolve_user_delta_credentials(account) is None:
        raise HTTPException(
            400,
            "Add and verify your Delta Exchange India API key in Profile before activating a Live algo.",
        )
    algo.is_active = next_active
    algo.last_status = "activated" if next_active else "paused"
    algo.last_message = "Algo activated and monitoring." if next_active else "Algo deactivated."
    if not next_active:
        algo.trailing_peak_pnl_usd = None
        algo.trailing_floor_pnl_usd = None
    db.add(
        AlgoExecutionLog(
            algo_id=algo.id,
            owner_key=algo.owner_key,
            event_type="activated" if next_active else "deactivated",
            mode=algo.execution_mode,
            details=algo.last_message,
        )
    )
    await db.flush()
    return serialize_algo(algo)


class AlgoModePayload(BaseModel):
    execution_mode: Literal["paper", "live"]


@router.patch("/{algo_id}/mode")
async def set_algo_mode(algo_id: int, payload: AlgoModePayload, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    if payload.execution_mode == "live" and algo.is_active and resolve_user_delta_credentials(account) is None:
        raise HTTPException(
            400,
            "Add and verify your Delta Exchange India API key in Profile before switching an active algo to Live.",
        )
    if algo.execution_mode != payload.execution_mode:
        algo.execution_mode = payload.execution_mode
        algo.last_message = f"Switched execution mode to {payload.execution_mode.upper()}."
        db.add(
            AlgoExecutionLog(
                algo_id=algo.id,
                owner_key=algo.owner_key,
                event_type="mode_changed",
                mode=payload.execution_mode,
                details=algo.last_message,
            )
        )
        await db.flush()
    return serialize_algo(algo)


@router.post("/{algo_id}/evaluate")
async def evaluate_now(algo_id: int, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    res = await evaluate_algo_cycle(db, algo, account, force_check=True)
    return {"algo": serialize_algo(algo), "evaluation": res}


@router.post("/emergency-stop")
async def emergency_stop_all(account: Account, db: Database):
    """Immediately pause all active algos for the authenticated owner without closing exchange positions."""
    owner_key = owner_key_for(account)
    active_algos = list(
        await db.scalars(
            select(AlgoStrategy).where(
                AlgoStrategy.owner_key == owner_key,
                AlgoStrategy.is_active.is_(True),
            )
        )
    )
    for algo in active_algos:
        algo.is_active = False
        algo.last_status = "emergency_stopped"
        algo.last_message = "Paused by Emergency Stop (existing exchange positions left untouched)."
        db.add(
            AlgoExecutionLog(
                algo_id=algo.id,
                owner_key=algo.owner_key,
                event_type="emergency_stop",
                mode=algo.execution_mode,
                details=algo.last_message,
            )
        )
    await db.flush()
    if active_algos:
        fire_action_email(
            account,
            event_type="EMERGENCY STOP",
            title=f"Emergency Stop Activated ({len(active_algos)} Algo{'s' if len(active_algos) != 1 else ''})",
            subtitle="All active algos were immediately paused. Existing exchange positions were left untouched.",
            mode="LIVE",
            details={
                "Paused Algos": ", ".join(a.name for a in active_algos),
                "Paused Count": len(active_algos),
            },
        )
    return {"paused_count": len(active_algos)}


@router.delete("/{algo_id}")
async def delete_algo(algo_id: int, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    await db.delete(algo)
    await db.flush()
    return {"deleted": algo_id}
