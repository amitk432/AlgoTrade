import asyncio
from datetime import UTC, datetime
from json import dumps, loads
from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import desc, or_, select, text
from sqlalchemy.orm import defer

from app.core.security import Account
from app.db.database import LOCK_ALGO, sessions, try_xact_lock
from app.db.dependencies import Database
from app.integrations.delta_exchange.client import (
    DeltaClient,
    public_btc_option_tickers,
    public_history_candles,
    public_option_tickers,
)
from app.models.algo_models import AlgoExecutionLog, AlgoStrategy, AlgoTradeCycle
from app.models.user_models import AuditEvent
from app.schemas.algo_schemas import AlgoStrategyPayload
from app.services.algo_engine import (
    evaluate_algo_cycle,
    serialize_algo,
    serialize_cycle,
)
from app.services.delta_credentials import resolve_user_delta_credentials
from app.services.email_notifications import fire_action_email
from app.services.finance_math import DEFAULT_BTC_OPTION_CONTRACT_VALUE
from app.services.lot_balancer import expected_leg_lots
from app.services.portfolio_services import (
    IST,
    _enrich_positions,
    _estimate_positions_roundtrip_fee_usd,
    cancel_opening_orders,
    close_all_active_positions,
    owner_key_for,
    record_exit_reason,
)
from app.services.trading_permissions import TradingBlocked, allowed, permission_for

router = APIRouter(prefix="/algos")


async def _get_owned_algo(db, account: Account, algo_id: int) -> AlgoStrategy:
    owner_key = owner_key_for(account)
    algo = await db.scalar(
        select(AlgoStrategy).where(AlgoStrategy.id == algo_id, AlgoStrategy.owner_key == owner_key, AlgoStrategy.strategy_type != "delta_neutral")
    )
    if algo is None:
        raise HTTPException(404, "Algo strategy not found.")
    return algo


# Rules of closed trades never change, so each is read once per process. Their recorded samples (up to 1,440 per
# trade) are only for the timeline; loading them on every poll was most of this endpoint's cost.
_CLOSED_RULES: dict[int, dict | None] = {}


async def _exit_rules(db, cycles: list[AlgoTradeCycle]) -> dict[int, dict | None]:
    """exit_thresholds without samples, by cycle id, for cycles loaded with that column deferred."""
    missing = [c.id for c in cycles if c.status != "closed" or c.id not in _CLOSED_RULES]
    found: dict[int, dict | None] = {}
    if missing:
        rows = await db.execute(select(AlgoTradeCycle.id, AlgoTradeCycle.exit_thresholds).where(AlgoTradeCycle.id.in_(missing)))
        found = {cid: {k: v for k, v in (rules or {}).items() if k != "samples"} or None for cid, rules in rows}
    if len(_CLOSED_RULES) > 20_000:
        _CLOSED_RULES.clear()
    out = {c.id: found[c.id] if c.id in found else _CLOSED_RULES.get(c.id) for c in cycles}
    _CLOSED_RULES.update((c.id, out[c.id]) for c in cycles if c.status == "closed")
    return out


@router.get("/available-margin")
async def get_available_margin(account: Account):
    """Lightweight live available margin lookup for Auto (% of capital) algo sizing previews."""
    from app.services.algo_engine import available_margin_usd

    creds = resolve_user_delta_credentials(account)
    if creds is None:
        return {"configured": False, "available_margin_usd": None, "max_leverage_cap": getattr(account, "max_leverage_cap", None)}
    client = DeltaClient(creds[0], creds[1])
    try:
        avail = await available_margin_usd(client)
        return {
            "configured": True,
            "available_margin_usd": avail,
            "max_leverage_cap": getattr(account, "max_leverage_cap", None),
        }
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        return {
            "configured": True,
            "available_margin_usd": None,
            "max_leverage_cap": getattr(account, "max_leverage_cap", None),
        }


@router.get("/cycles")
async def list_cycles(
    account: Account,
    db: Database,
    before: Annotated[int | None, Query(gt=0)] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
):
    """Trade history, newest first. Pass next_before from one page as `before` for the next."""
    query = (
        select(AlgoTradeCycle)
        .join(AlgoStrategy, AlgoStrategy.id == AlgoTradeCycle.algo_id)
        .where(AlgoTradeCycle.owner_key == owner_key_for(account), AlgoStrategy.strategy_type != "delta_neutral")
        .options(defer(AlgoTradeCycle.exit_thresholds))
        .order_by(desc(AlgoTradeCycle.id))
        .limit(limit + 1)
    )
    if before is not None:
        query = query.where(AlgoTradeCycle.id < before)
    rows = list((await db.scalars(query)).all())
    page = rows[:limit]
    rules = await _exit_rules(db, page)
    return {"cycles": [serialize_cycle(c, rules=rules[c.id]) for c in page], "next_before": page[-1].id if len(rows) > limit else None}


@router.get("")
async def list_algos(account: Account, db: Database):
    # Already plain JSON values: sending it directly skips FastAPI's encoder, half the CPU of this polled endpoint.
    return JSONResponse(await algo_overview(account, db))


async def algo_overview(account, db) -> dict:
    owner_key = owner_key_for(account)
    algos = list(
        (
            await db.scalars(
                select(AlgoStrategy)
                .where(AlgoStrategy.owner_key == owner_key, AlgoStrategy.strategy_type != "delta_neutral")
                .order_by(desc(AlgoStrategy.is_active), desc(AlgoStrategy.updated_at))
            )
        ).all()
    )
    logs = list(
        (
            await db.scalars(
                select(AlgoExecutionLog)
                .where(AlgoExecutionLog.owner_key == owner_key, AlgoExecutionLog.algo_id.in_([a.id for a in algos]))
                .order_by(desc(AlgoExecutionLog.created_at), desc(AlgoExecutionLog.id))
                .limit(40)
            )
        ).all()
    )
    cycles = list(
        (
            await db.scalars(
                select(AlgoTradeCycle)
                .where(AlgoTradeCycle.owner_key == owner_key, AlgoTradeCycle.algo_id.in_([a.id for a in algos]))
                .options(defer(AlgoTradeCycle.exit_thresholds))
                .order_by(desc(AlgoTradeCycle.entry_time_utc), desc(AlgoTradeCycle.id))
            )
        ).all()
    )
    rules = await _exit_rules(db, cycles)
    # Use the same complete history for performance and the filterable history table.
    recent_cycles = cycles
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

    def _cycle_sort_key(c: AlgoTradeCycle) -> tuple[datetime, int]:
        ts = c.exit_time_utc or c.entry_time_utc
        if ts is None:
            return (datetime.min.replace(tzinfo=UTC), c.id or 0)
        return (ts if ts.tzinfo else ts.replace(tzinfo=UTC), c.id or 0)

    algo_symbol_by_id = {a.id: (getattr(a, "symbol", "BTC") or "BTC").upper() for a in algos}
    serialized_algos = []
    main_chart: list[dict] = []
    running_total = 0.0
    for c in sorted(cycles, key=_cycle_sort_key):
        running_total = round(running_total + (c.net_pnl_usd or 0.0), 2)
        sym = algo_symbol_by_id.get(c.algo_id) or ("XAUT" if "-XAUT-" in (c.call_symbol or "") else "BTC")
        main_chart.append(
            {
                "cycle_id": c.id,
                "algo_id": c.algo_id,
                "algo_name": c.algo_name,
                "symbol": sym,
                "mode": c.mode,
                "time": _cycle_sort_key(c)[0].isoformat() if (c.exit_time_utc or c.entry_time_utc) else "",
                "pnl_usd": round(c.net_pnl_usd or 0.0, 2),
                "cumulative_pnl_usd": running_total,
                "status": c.status,
            }
        )

    for a in algos:
        a_cycles = cycles_by_algo.get(a.id, [])
        a_closed = [c for c in a_cycles if c.status == "closed"]
        a_active = [c for c in a_cycles if c.status in ("open", "paper")]
        a_pnl_cycles = a_closed + a_active
        a_wins = sum(1 for c in a_closed if c.net_pnl_usd > 0)
        a_losses = sum(1 for c in a_closed if c.net_pnl_usd < 0)
        a_gross = round(sum(c.gross_pnl_usd for c in a_pnl_cycles), 2)
        a_fees = round(sum(c.fees_usd for c in a_pnl_cycles), 2)
        a_net = round(sum(c.net_pnl_usd for c in a_pnl_cycles), 2)
        a_curve = []
        a_cum = 0.0
        for c in sorted(a_cycles, key=_cycle_sort_key):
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

    def _serialize_cycle_with_symbol(c: AlgoTradeCycle) -> dict:
        row = serialize_cycle(c, rules=rules[c.id])
        row["symbol"] = algo_symbol_by_id.get(c.algo_id) or ("XAUT" if "-XAUT-" in (c.call_symbol or "") else "BTC")
        return row

    return {
        "algos": serialized_algos,
        "cycles": [_serialize_cycle_with_symbol(c) for c in recent_cycles],
        "main_chart": main_chart,
        "performance": {
            "total_cycles": len(cycles),
            "closed_cycles": len(closed_cycles),
            "wins": wins,
            "losses": losses,
            "win_rate_pct": round((wins / (wins + losses)) * 100.0, 1) if (wins + losses) else None,
            "total_net_pnl_usd": round(sum(c.net_pnl_usd for c in cycles if c.status in ("closed", "open", "paper")), 2),
        },
        "logs": [
            {
                "id": log.id,
                "algo_id": log.algo_id,
                "symbol": algo_symbol_by_id.get(log.algo_id, "BTC"),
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


@router.get("/cycles/{cycle_id}/timeline")
async def get_cycle_timeline(cycle_id: int, account: Account, db: Database):
    owner_key = owner_key_for(account)
    cycle = await db.scalar(
        select(AlgoTradeCycle).where(AlgoTradeCycle.id == cycle_id, AlgoTradeCycle.owner_key == owner_key)
    )
    if cycle is None:
        raise HTTPException(404, "Trade cycle not found.")

    sym = "XAUT" if "-XAUT-" in (cycle.call_symbol or "") or "-XAUT-" in (cycle.put_symbol or "") else "BTC"
    spot_sym = ".DEXAUTUSD" if sym == "XAUT" else ".DEXBTUSD"

    now_utc = datetime.now(UTC)
    entry_dt = cycle.entry_time_utc
    if entry_dt is None:
        return {"cycle_id": cycle.id, "symbol": sym, "resolution": "5m", "bars": []}
    if entry_dt.tzinfo is None:
        entry_dt = entry_dt.replace(tzinfo=UTC)
    end_dt = cycle.exit_time_utc or now_utc
    if end_dt.tzinfo is None:
        end_dt = end_dt.replace(tzinfo=UTC)

    start_ts = int(entry_dt.timestamp())
    end_ts = max(start_ts + 60, int(end_dt.timestamp()))
    duration_secs = end_ts - start_ts
    resolution = "1m" if duration_secs <= 4 * 3600 else "5m"
    step = 60 if resolution == "1m" else 300

    ce_sym = cycle.call_symbol or ""
    pe_sym = cycle.put_symbol or ""
    ce_task = public_history_candles(f"MARK:{ce_sym}", resolution, start_ts - step, end_ts + step) if ce_sym else asyncio.sleep(0, result=[])
    pe_task = public_history_candles(f"MARK:{pe_sym}", resolution, start_ts - step, end_ts + step) if pe_sym else asyncio.sleep(0, result=[])
    sp_task = public_history_candles(spot_sym, resolution, start_ts - step, end_ts + step)
    ce_bars, pe_bars, sp_bars = await asyncio.gather(ce_task, pe_task, sp_task)

    ce_map = {int(b["time"]): float(b["close"]) for b in ce_bars if b.get("close") is not None}
    pe_map = {int(b["time"]): float(b["close"]) for b in pe_bars if b.get("close") is not None}
    sp_map = {int(b["time"]): float(b["close"]) for b in sp_bars if b.get("close") is not None}

    all_ts = sorted(t for t in set(ce_map) & set(pe_map) if t >= start_ts and t + step <= int(end_dt.timestamp()))
    entry_comb = float(cycle.entry_combined_premium_usd or 0.0)
    try:
        entries = [o for o in loads(cycle.orders_json or "[]") if o.get("action") == "ENTRY" and o.get("price") and o.get("size")]
        entry_px = {
            symbol: sum(float(o["price"]) * float(o["size"]) for o in entries if o["symbol"] == symbol)
            / sum(float(o["size"]) for o in entries if o["symbol"] == symbol)
            for symbol in {o["symbol"] for o in entries}
        }
    except (ValueError, KeyError, TypeError, AttributeError):
        entry_px = {}
    # Balanced legs carry different lots, so P&L must be summed per leg rather than on the combined premium.
    ce_lots, pe_lots = expected_leg_lots(cycle, ce_sym) or 1, expected_leg_lots(cycle, pe_sym) or 1
    ce_entry, pe_entry = entry_px.get(ce_sym, entry_comb / 2), entry_px.get(pe_sym, entry_comb / 2)
    entry_credit = (ce_entry * ce_lots + pe_entry * pe_lots) * DEFAULT_BTC_OPTION_CONTRACT_VALUE
    scale = (ce_lots + pe_lots) / 2 * DEFAULT_BTC_OPTION_CONTRACT_VALUE
    fees_usd = float(cycle.fees_usd or 0.0)
    algo = await db.get(AlgoStrategy, cycle.algo_id)
    recorded_thresholds = getattr(cycle, "exit_thresholds", None)

    def _resolve_amt(raw_val: float, unit: str) -> float:
        if unit == "percent":
            return round(entry_credit * (raw_val / 100.0), 4)
        if unit == "points":
            return round(raw_val * scale, 4)
        return round(raw_val, 4)

    sl_raw = float(getattr(algo, "combined_stop_loss_usd", 50.0) or 50.0)
    sl_unit = getattr(algo, "combined_sl_unit", "percent") or "percent"
    tp_raw = float(getattr(algo, "combined_take_profit_usd", 50.0) or 50.0)
    tp_unit = getattr(algo, "combined_tp_unit", "percent") or "percent"
    last_ce = None
    last_pe = None
    last_sp = float(cycle.entry_spot_usd) if cycle.entry_spot_usd else None
    bars: list[dict] = []

    for t in all_ts:
        if t in ce_map:
            last_ce = ce_map[t]
        if t in pe_map:
            last_pe = pe_map[t]
        if t in sp_map:
            last_sp = sp_map[t]
        if last_ce is None or last_pe is None:
            continue
        comb = round(last_ce + last_pe, 4)
        if entry_comb <= 0:
            entry_comb, ce_entry, pe_entry = comb, last_ce, last_pe
            entry_credit = (ce_entry * ce_lots + pe_entry * pe_lots) * DEFAULT_BTC_OPTION_CONTRACT_VALUE
        gross = ((ce_entry - last_ce) * ce_lots + (pe_entry - last_pe) * pe_lots) * DEFAULT_BTC_OPTION_CONTRACT_VALUE
        net = round(gross - fees_usd, 2)

        hard_sl_usd = -recorded_thresholds["stop_loss_usd"] if recorded_thresholds else _resolve_amt(sl_raw, sl_unit)
        hard_tp_usd = recorded_thresholds["take_profit_usd"] if recorded_thresholds else _resolve_amt(tp_raw, tp_unit)
        bars.append(
            {
                "time_ist": datetime.fromtimestamp(t + step, IST).strftime("%d %b %H:%M"),
                "spot": round(last_sp, 2) if last_sp is not None else None,
                "call_price": round(last_ce, 4),
                "put_price": round(last_pe, 4),
                "combined_premium": comb,
                "pnl_usd": round(gross, 2),
                "net_pnl_usd": net,
                "fees_usd": round(fees_usd, 2),
                "sl_usd": -hard_sl_usd if recorded_thresholds else None,
                "sl_rule": "hard_sl",
                "tp_usd": hard_tp_usd if recorded_thresholds else None,
            }
        )

    samples = (recorded_thresholds or {}).get("samples", [])
    if samples:
        resolution = "1m"  # the monitor records one sample a minute whatever the trade's length
        bars = [{**sample, "time_ist": datetime.fromisoformat(sample["time"]).astimezone(IST).strftime("%d %b %H:%M:%S"),
                 "net_pnl_usd": round(sample["pnl_usd"] - sample["fees_usd"], 2), "recorded_monitor": True} for sample in samples]

    if cycle.exit_time_utc is not None:
        bars.append({
            "time_ist": end_dt.astimezone(IST).strftime("%d %b %H:%M:%S"),
            "spot": cycle.exit_spot_usd,
            "combined_premium": float(cycle.exit_combined_premium_usd or 0),
            "pnl_usd": cycle.gross_pnl_usd,
            "net_pnl_usd": cycle.net_pnl_usd,
            "fees_usd": fees_usd,
            "sl_usd": ((recorded_thresholds.get("protected_stop_usd") if recorded_thresholds.get("protected_stop_usd") is not None else recorded_thresholds.get("stop_loss_usd")) if recorded_thresholds else None),
            "sl_rule": "recorded",
            "tp_usd": recorded_thresholds.get("take_profit_usd") if recorded_thresholds and recorded_thresholds.get("tp_enabled") else None,
            "recorded_exit": True,
        })

    initial_sl_usd = (
        recorded_thresholds["stop_loss_usd"] if recorded_thresholds
        else round(-_resolve_amt(sl_raw, sl_unit), 2) if entry_comb > 0 else None
    )

    return {
        "cycle_id": cycle.id,
        "symbol": sym,
        "resolution": resolution,
        "initial_sl_usd": initial_sl_usd,
        "bars": bars,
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
        call_moneyness=payload.call_moneyness,
        put_moneyness=payload.put_moneyness,
        entry_time_ist=payload.entry_time_ist,
        exit_time_ist=payload.exit_time_ist,
        exit_next_day=payload.exit_next_day,
        active_days_json=dumps(payload.active_days),
        lots_per_leg=payload.lots_per_leg,
        sizing_mode=payload.sizing_mode or ("balanced" if payload.normalize_lots_enabled else "fixed"),
        capital_allocation_pct=payload.capital_allocation_pct,
        margin_buffer_pct=payload.margin_buffer_pct,
        virtual_capital_usd=payload.virtual_capital_usd,
        capital_ceiling_usd=payload.capital_ceiling_usd,
        max_total_lots=payload.max_total_lots,
        max_sl_risk_pct=payload.max_sl_risk_pct,
        clamp_to_bid_depth=payload.clamp_to_bid_depth,
        normalize_lots_enabled=payload.normalize_lots_enabled,
        total_lots=payload.total_lots if payload.total_lots is not None else (
            payload.lots_per_leg * 2 if payload.normalize_lots_enabled else None
        ),
        normalize_price_source=payload.normalize_price_source,
        leverage=payload.leverage,
        # Inherit Profile's max leverage cap ONLY when creating a new algo.
        max_leverage_cap=(
            payload.max_leverage_cap
            if payload.max_leverage_cap is not None
            else (getattr(account, "max_leverage_cap", None) if account is not None else None)
        ),
        sideways_filter_enabled=payload.sideways_filter_enabled,
        max_spot_move_pct=payload.max_spot_move_pct,
        prem_diff_filter_enabled=payload.prem_diff_filter_enabled,
        max_prem_diff_pct=payload.max_prem_diff_pct,
        prem_diff_scan_before_minutes=payload.prem_diff_scan_before_minutes,
        prem_diff_enter_on_timeout=payload.prem_diff_enter_on_timeout,
        prem_diff_price_source=payload.prem_diff_price_source,
        combined_prem_filter_enabled=payload.combined_prem_filter_enabled,
        min_combined_premium_usd=payload.min_combined_premium_usd,
        max_combined_premium_usd=payload.max_combined_premium_usd,
        combined_stop_loss_usd=payload.combined_stop_loss_usd,
        combined_sl_unit=payload.combined_sl_unit,
        combined_take_profit_usd=payload.combined_take_profit_usd,
        combined_tp_unit=payload.combined_tp_unit,
        trailing_sl_enabled=payload.trailing_sl_enabled,
        trailing_sl_activate_usd=payload.trailing_sl_activate_usd,
        trailing_activate_unit=payload.trailing_activate_unit,
        trailing_sl_offset_usd=payload.trailing_sl_offset_usd,
        trailing_offset_unit=payload.trailing_offset_unit,
        disable_tp_on_trailing=payload.disable_tp_on_trailing,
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


class RenameAlgo(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=2, max_length=120)


@router.patch("/{algo_id}/name")
async def rename_algo(algo_id: int, payload: RenameAlgo, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    algo.name = payload.name
    await db.flush()
    return serialize_algo(algo)


@router.put("/{algo_id}")
async def update_algo(algo_id: int, payload: AlgoStrategyPayload, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    if not await try_xact_lock(db, LOCK_ALGO, algo.id):
        raise HTTPException(409, "Strategy is currently evaluating. Retry shortly.")
    if algo.is_active and payload.execution_mode == "live" and resolve_user_delta_credentials(account) is None:
        raise HTTPException(
            400,
            "Add and verify your Delta Exchange India API key in Profile before switching an active algo to Live.",
        )
    normalize_on = payload.normalize_lots_enabled

    algo.name = payload.name
    algo.strategy_type = payload.strategy_type
    algo.execution_mode = payload.execution_mode
    algo.symbol = payload.symbol
    algo.expiry_mode = payload.expiry_mode
    algo.call_moneyness = payload.call_moneyness
    algo.put_moneyness = payload.put_moneyness
    algo.entry_time_ist = payload.entry_time_ist
    algo.exit_time_ist = payload.exit_time_ist
    algo.exit_next_day = payload.exit_next_day
    algo.active_days_json = dumps(payload.active_days)
    algo.lots_per_leg = payload.lots_per_leg
    algo.sizing_mode = payload.sizing_mode or ("balanced" if normalize_on else "fixed")
    algo.capital_allocation_pct = payload.capital_allocation_pct
    algo.margin_buffer_pct = payload.margin_buffer_pct
    algo.virtual_capital_usd = payload.virtual_capital_usd
    algo.capital_ceiling_usd = payload.capital_ceiling_usd
    algo.max_total_lots = payload.max_total_lots
    algo.max_sl_risk_pct = payload.max_sl_risk_pct
    algo.clamp_to_bid_depth = payload.clamp_to_bid_depth
    algo.normalize_lots_enabled = normalize_on
    algo.total_lots = (
        payload.total_lots
        if payload.total_lots is not None
        else (payload.lots_per_leg * 2 if normalize_on else None)
    )
    algo.normalize_price_source = payload.normalize_price_source
    algo.leverage = payload.leverage
    # Preserve existing algo's max_leverage_cap unless explicitly sent in the update payload.
    if "max_leverage_cap" in payload.model_fields_set:
        algo.max_leverage_cap = payload.max_leverage_cap
    algo.sideways_filter_enabled = payload.sideways_filter_enabled
    algo.max_spot_move_pct = payload.max_spot_move_pct
    algo.prem_diff_filter_enabled = payload.prem_diff_filter_enabled
    algo.max_prem_diff_pct = payload.max_prem_diff_pct
    algo.prem_diff_scan_before_minutes = payload.prem_diff_scan_before_minutes
    algo.prem_diff_enter_on_timeout = payload.prem_diff_enter_on_timeout
    algo.prem_diff_price_source = payload.prem_diff_price_source
    algo.combined_prem_filter_enabled = payload.combined_prem_filter_enabled
    algo.min_combined_premium_usd = payload.min_combined_premium_usd
    algo.max_combined_premium_usd = payload.max_combined_premium_usd
    algo.combined_stop_loss_usd = payload.combined_stop_loss_usd
    algo.combined_sl_unit = payload.combined_sl_unit
    algo.combined_take_profit_usd = payload.combined_take_profit_usd
    algo.combined_tp_unit = payload.combined_tp_unit
    algo.trailing_sl_enabled = payload.trailing_sl_enabled
    algo.trailing_sl_activate_usd = payload.trailing_sl_activate_usd
    algo.trailing_activate_unit = payload.trailing_activate_unit
    algo.trailing_sl_offset_usd = payload.trailing_sl_offset_usd
    algo.trailing_offset_unit = payload.trailing_offset_unit
    algo.disable_tp_on_trailing = payload.disable_tp_on_trailing
    algo.breakeven_enabled = payload.breakeven_enabled
    algo.move_sl_to_breakeven_usd = payload.move_sl_to_breakeven_usd
    algo.breakeven_unit = payload.breakeven_unit
    algo.breakeven_buffer_usd = payload.breakeven_buffer_usd
    algo.edited_at = datetime.now(UTC)
    algo.trailing_floor_pnl_usd = None
    if not payload.trailing_sl_enabled and not payload.breakeven_enabled:
        algo.trailing_peak_pnl_usd = None
    db.add(
        AlgoExecutionLog(
            algo_id=algo.id,
            owner_key=algo.owner_key,
            event_type="updated",
            mode=algo.execution_mode,
            details=f"Strategy configuration updated ({algo.symbol}, {algo.entry_time_ist}->{algo.exit_time_ist} IST).",
        )
    )
    await db.flush()
    return serialize_algo(algo)


@router.delete("/{algo_id}", status_code=204)
async def delete_algo(algo_id: int, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    if not await try_xact_lock(db, LOCK_ALGO, algo.id):
        raise HTTPException(409, "Strategy is currently evaluating. Retry shortly.")
    open_live = await db.scalar(
        select(AlgoTradeCycle.id).where(
            AlgoTradeCycle.algo_id == algo.id,
            AlgoTradeCycle.mode == "live",
            AlgoTradeCycle.status == "open",
        ).limit(1)
    )
    if open_live is not None:
        raise HTTPException(
            409,
            "Cannot delete an algo with an open live trade. Close the active cycle first.",
        )
    await db.delete(algo)
    await db.flush()


class ProtectionSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    trailing_sl_enabled: bool
    breakeven_enabled: bool


@router.patch("/{algo_id}/protection")
async def update_algo_protection(algo_id: int, payload: ProtectionSettings, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    if not await try_xact_lock(db, LOCK_ALGO, algo.id):
        raise HTTPException(409, "Strategy is currently evaluating. Retry shortly.")
    algo.trailing_sl_enabled = payload.trailing_sl_enabled
    algo.breakeven_enabled = payload.breakeven_enabled
    algo.edited_at = datetime.now(UTC)
    algo.trailing_floor_pnl_usd = None
    if not payload.trailing_sl_enabled and not payload.breakeven_enabled:
        algo.trailing_peak_pnl_usd = None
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


@router.post("/cycles/{cycle_id}/close")
async def close_algo_cycle(cycle_id: int, account: Account, db: Database):
    owner = owner_key_for(account)
    cycle = await db.scalar(select(AlgoTradeCycle).where(AlgoTradeCycle.id == cycle_id, AlgoTradeCycle.owner_key == owner))
    if cycle is None:
        raise HTTPException(404, "Trade cycle not found.")
    algo = await _get_owned_algo(db, account, cycle.algo_id)
    if not await try_xact_lock(db, LOCK_ALGO, algo.id):
        raise HTTPException(409, "This algo is being evaluated right now; try again in a moment.")
    await db.refresh(cycle)
    await db.refresh(algo)
    if cycle.status not in ("open", "paper"):
        raise HTTPException(409, "This cycle is already closed.")
    if cycle.mode == "live":
        mode = await permission_for(account)()
        if not allowed(mode, "place_order", reduce_only=True):
            raise TradingBlocked(mode, "place_order")
        symbols = (cycle.call_symbol, cycle.put_symbol)
        overlap = await db.scalar(select(AlgoTradeCycle.id).where(
            AlgoTradeCycle.owner_key == owner, AlgoTradeCycle.id != cycle.id,
            AlgoTradeCycle.mode == "live", AlgoTradeCycle.status == "open",
            or_(AlgoTradeCycle.call_symbol.in_(symbols), AlgoTradeCycle.put_symbol.in_(symbols)),
        ).limit(1))
        if overlap is not None:
            raise HTTPException(409, "Another open live cycle shares these contracts. Manage the shared exposure in Portfolio.")
    result = await evaluate_algo_cycle(db, algo, account, manual_close_cycle_id=cycle.id)
    return {"algo": serialize_algo(algo), "cycle": serialize_cycle(cycle), "evaluation": result}


@router.post("/{algo_id}/evaluate")
async def evaluate_now(algo_id: int, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    if not await try_xact_lock(db, LOCK_ALGO, algo.id):
        raise HTTPException(409, "This algo is being evaluated right now; try again in a moment.")
    # force_check enters now (live orders when the account is LIVE and no cycle is open); exits behave as on a tick
    res = await evaluate_algo_cycle(db, algo, account, force_check=True)
    return {"algo": serialize_algo(algo), "evaluation": res}


class EmergencyStopRequest(BaseModel):
    flatten: bool = False  # also close every open position on the account (reduce-only market orders)


async def _pause_all_algos(owner_key: str, message: str) -> list[str]:
    """Pause in its own committed transaction BEFORE touching the exchange. Taking each algo's lock (blocking)
    waits out a tick that is mid-entry, so no entry can land after the stop."""
    async with sessions.begin() as tx:
        algos = list(
            await tx.scalars(
                select(AlgoStrategy).where(AlgoStrategy.owner_key == owner_key, AlgoStrategy.is_active.is_(True))
            )
        )
        for algo in algos:
            if tx.bind.dialect.name == "postgresql":
                await tx.execute(text("SELECT pg_advisory_xact_lock(:ns, :key)"), {"ns": LOCK_ALGO, "key": algo.id})
            algo.is_active = False
            algo.last_status = "emergency_stopped"
            algo.last_message = message
            tx.add(
                AlgoExecutionLog(
                    algo_id=algo.id, owner_key=owner_key, event_type="emergency_stop", mode=algo.execution_mode, details=message
                )
            )
        return [a.name for a in algos]


@router.post("/emergency-stop")
async def emergency_stop_all(account: Account, db: Database, body: EmergencyStopRequest | None = None):
    """Pause every algo, cancel resting orders that could open positions (stops and reduce-only orders stay),
    and optionally close all open positions. Each step reports its own failures; none is skipped silently."""
    flatten = bool(body and body.flatten)
    owner_key = owner_key_for(account)
    paused = await _pause_all_algos(
        owner_key,
        "Paused by Emergency Stop" + (" (positions closed)." if flatten else " (open positions still protected)."),
    )
    cancelled: list[dict] = []
    closed: list[dict] = []
    errors: list[str] = []
    positions: list[dict] = []
    es_pnl: float | None = None
    es_fees: float | None = None
    es_spot: float | None = None
    creds = resolve_user_delta_credentials(account)
    if creds is None:
        if flatten:
            errors.append("No Delta API key connected: positions could not be closed.")
    else:
        client = DeltaClient(*creds, permission=permission_for(account))
        try:
            cancelled, cancel_errors = await cancel_opening_orders(client)
            errors += cancel_errors
        except HTTPException as exc:
            errors.append(f"open orders: {exc.detail}")
        if flatten:
            try:
                raw_pos = await client.margined_positions()
                open_syms = [str(p.get("product_symbol") or (p.get("product") or {}).get("symbol") or "").upper() for p in raw_pos]
                tickers: list[dict] = []
                try:
                    if any("-BTC-" in s for s in open_syms):
                        tickers.extend(await public_btc_option_tickers())
                    if any("-XAUT-" in s for s in open_syms):
                        tickers.extend(await public_option_tickers("XAUT"))
                except (HTTPException, ValueError, TypeError):
                    tickers = []
                t_by_sym = {t["symbol"]: t for t in tickers if t.get("symbol")}
                positions = _enrich_positions(raw_pos, t_by_sym)
                if positions:
                    es_pnl = round(sum(float(p.get("unrealized_pnl_usd") or 0) for p in positions), 2)
                    es_fees = _estimate_positions_roundtrip_fee_usd(positions)
                    es_spot = next((float(p["spot_price"]) for p in positions if p.get("spot_price")), None)
                closed = await close_all_active_positions(client, positions, tag="es")
                record_exit_reason(db, account, closed, "Emergency stop closed every open position.")
                if len(closed) < len(positions):
                    errors.append(f"Closed {len(closed)}/{len(positions)} positions; close the rest on Delta now.")
            except HTTPException as exc:
                errors.append(f"close positions: {exc.detail}")
    summary = (
        f"paused {len(paused)}, cancelled {len(cancelled)} order(s)"
        + (f", closed {len(closed)}/{len(positions)} position(s)" if flatten else "")
        + (f"; {len(errors)} error(s)" if errors else "")
    )
    db.add(AuditEvent(user_id=getattr(account, "id", None), owner_key=owner_key, kind="emergency_stop", detail=summary))
    fire_action_email(
        account,
        event_type="EMERGENCY STOP",
        title="Emergency stop activated" + (" · positions closed" if flatten else ""),
        subtitle=summary[:1].upper() + summary[1:] + ".",
        mode="LIVE",
        pnl_usd=es_pnl,
        fees_usd=es_fees,
        spot_usd=es_spot,
        positions=positions or None,
        details={
            # Contained only when every open position was closed (or there were none).
            "_exposure_unconfirmed": bool(positions) and (not flatten or len(closed) < len(positions)),
            "Paused Algos": ", ".join(paused) or "none",
            "Cancelled Orders": ", ".join(f"{c['symbol']} #{c['id']}" for c in cancelled) or "none",
            "Closed Positions": ", ".join(str(c["symbol"]) for c in closed) or ("none" if flatten else "not requested"),
            "Exit Time (IST)": datetime.now(UTC).astimezone(IST).strftime("%d %b %Y, %I:%M:%S %p IST"),
            "Errors": "; ".join(errors) or "none",
        },
    )
    return {
        "paused_count": len(paused),
        "paused": paused,
        "cancelled": cancelled,
        "closed": [{"symbol": c["symbol"]} for c in closed],
        "positions_found": len(positions),
        "flatten": flatten,
        "errors": errors,
    }
