import asyncio
from datetime import UTC, datetime
from json import dumps
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import desc, select, text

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
    evaluate_trailing_stop_loss,
    serialize_algo,
    serialize_cycle,
)
from app.services.delta_credentials import resolve_user_delta_credentials
from app.services.email_notifications import fire_action_email
from app.services.portfolio_services import (
    IST,
    _enrich_positions,
    _estimate_positions_roundtrip_fee_usd,
    cancel_opening_orders,
    close_all_active_positions,
    owner_key_for,
)
from app.services.trading_permissions import permission_for

router = APIRouter(prefix="/algos")


async def _get_owned_algo(db, account: Account, algo_id: int) -> AlgoStrategy:
    owner_key = owner_key_for(account)
    algo = await db.scalar(
        select(AlgoStrategy).where(AlgoStrategy.id == algo_id, AlgoStrategy.owner_key == owner_key, AlgoStrategy.strategy_type != "delta_neutral")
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
                .order_by(desc(AlgoTradeCycle.entry_time_utc), desc(AlgoTradeCycle.id))
            )
        ).all()
    )
    # Stats and curves use every cycle; only the cycle table is capped.
    recent_cycles = cycles[:50]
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
                "time": (c.exit_time_utc or c.entry_time_utc).isoformat() if (c.exit_time_utc or c.entry_time_utc) else "",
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
        row = serialize_cycle(c)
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

    all_ts = sorted({t for t in (set(ce_map) | set(pe_map) | set(sp_map)) if start_ts - step <= t <= end_ts + step})
    entry_comb = float(cycle.entry_combined_premium_usd or 0.0)
    scale = float(cycle.lots_per_leg or 1) * 0.001
    fees_usd = float(cycle.fees_usd or 0.0)
    algo = await db.get(AlgoStrategy, cycle.algo_id)
    recorded_thresholds = getattr(cycle, "exit_thresholds", None)

    def _resolve_amt(raw_val: float, unit: str, base_comb: float) -> float:
        if unit == "percent":
            return round(base_comb * scale * (raw_val / 100.0), 4)
        if unit == "points":
            return round(raw_val * scale, 4)
        return round(raw_val, 4)

    sl_raw = float(getattr(algo, "combined_stop_loss_usd", 50.0) or 50.0)
    sl_unit = getattr(algo, "combined_sl_unit", "percent") or "percent"
    tp_raw = float(getattr(algo, "combined_take_profit_usd", 50.0) or 50.0)
    tp_unit = getattr(algo, "combined_tp_unit", "percent") or "percent"
    be_enabled = bool(getattr(algo, "breakeven_enabled", False))
    be_raw_val = getattr(algo, "move_sl_to_breakeven_usd", None)
    be_raw = float(be_raw_val) if be_raw_val is not None else 10.0
    be_unit = getattr(algo, "breakeven_unit", "usd") or "usd"
    be_buf_val = getattr(algo, "breakeven_buffer_usd", None)
    be_buf = float(be_buf_val) if be_buf_val is not None else 1.0
    tr_enabled = bool(getattr(algo, "trailing_sl_enabled", False))
    tr_act_raw_val = getattr(algo, "trailing_sl_activate_usd", None)
    tr_act_raw = float(tr_act_raw_val) if tr_act_raw_val is not None else 20.0
    tr_act_unit = getattr(algo, "trailing_activate_unit", "usd") or "usd"
    tr_off_raw_val = getattr(algo, "trailing_sl_offset_usd", None)
    tr_off_raw = float(tr_off_raw_val) if tr_off_raw_val is not None else 10.0
    tr_off_unit = getattr(algo, "trailing_offset_unit", "usd") or "usd"
    disable_tp_on_trailing = bool(getattr(algo, "disable_tp_on_trailing", False))

    last_ce = None
    last_pe = None
    last_sp = float(cycle.entry_spot_usd) if cycle.entry_spot_usd else None
    peak_gross: float | None = 0.0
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
            entry_comb = comb
        gross = (entry_comb - comb) * scale
        net = round(gross - fees_usd, 2)

        hard_sl_usd = -recorded_thresholds["stop_loss_usd"] if recorded_thresholds else _resolve_amt(sl_raw, sl_unit, entry_comb)
        hard_tp_usd = recorded_thresholds["take_profit_usd"] if recorded_thresholds else _resolve_amt(tp_raw, tp_unit, entry_comb)
        be_act_usd = round(hard_tp_usd * (be_raw / 100.0), 4) if be_unit == "percent" else be_raw
        tr_act_usd = round(hard_tp_usd * (tr_act_raw / 100.0), 4) if tr_act_unit == "percent" else tr_act_raw
        peak_for_off = max(peak_gross or 0.0, gross)
        tr_off_usd = round(max(0.0, peak_for_off) * (abs(tr_off_raw) / 100.0), 4) if tr_off_unit == "percent" else tr_off_raw

        decision = evaluate_trailing_stop_loss(
            trailing_enabled=tr_enabled,
            activate_usd=tr_act_usd,
            offset_usd=tr_off_usd,
            hard_sl_usd=hard_sl_usd,
            hard_tp_usd=hard_tp_usd,
            peak_pnl_usd=peak_gross,
            current_pnl_usd=gross,
            breakeven_enabled=be_enabled,
            breakeven_activate_usd=be_act_usd,
            breakeven_buffer_usd=be_buf,
            estimated_fees_usd=fees_usd,
            disable_tp_on_trailing=disable_tp_on_trailing,
        )
        peak_gross = decision["peak_pnl_usd"]
        floor_gross = decision["floor_pnl_usd"]
        sl_gross = round(float(floor_gross) if floor_gross is not None else -hard_sl_usd, 2)

        bars.append(
            {
                "time_ist": datetime.fromtimestamp(t, IST).strftime("%d %b %H:%M"),
                "spot": round(last_sp, 2) if last_sp is not None else None,
                "call_price": round(last_ce, 4),
                "put_price": round(last_pe, 4),
                "combined_premium": comb,
                "pnl_usd": round(gross, 2),
                "net_pnl_usd": net,
                "fees_usd": round(fees_usd, 2),
                "sl_usd": sl_gross,
                "sl_rule": decision.get("active_rule") or ("hard_sl" if hard_sl_usd > 0 else None),
                "breakeven_superseded": bool(decision.get("breakeven_superseded", False)),
            }
        )

    initial_sl_usd = (
        recorded_thresholds["stop_loss_usd"] if recorded_thresholds
        else round(-_resolve_amt(sl_raw, sl_unit, entry_comb), 2) if entry_comb > 0 else None
    )

    return {
        "cycle_id": cycle.id,
        "symbol": sym,
        "resolution": resolution,
        "initial_sl_usd": initial_sl_usd,
        "bars": bars,
    }


@router.get("/options-preview")
async def get_options_preview(
    account: Account,
    symbol: Literal["BTC", "XAUT"] = "XAUT",
    expiry_mode: Literal["daily", "next_day", "weekly"] = "daily",
):
    """Fetch live Delta Exchange India option chain, ATM straddle quote, Greeks, and contract specs."""
    from datetime import UTC, datetime

    from app.integrations.delta_exchange.client import (
        public_btc_spot,
        public_option_tickers,
        public_xaut_spot,
    )
    from app.services.algo_engine import _pick_atm_straddle, settlement_utc_for
    from app.services.finance_math import (
        DEFAULT_BTC_OPTION_CONTRACT_VALUE,
        num,
        option_fee_per_btc,
    )
    from app.services.portfolio_services import IST, _parse_symbol_expiry

    tickers = await public_option_tickers(symbol)
    spot = next((num(t.get("spot_price")) for t in tickers if t.get("spot_price")), None)
    if spot is None or spot <= 0:
        spot = await (public_xaut_spot() if symbol == "XAUT" else public_btc_spot())
    now_utc = datetime.now(UTC)
    settle_utc = settlement_utc_for(symbol)
    settle_ist = datetime.combine(now_utc.date(), settle_utc, UTC).astimezone(IST).strftime("%H:%M IST")

    picked = _pick_atm_straddle(tickers, spot or 0.0, expiry_mode, now_utc, asset=symbol) if spot else None

    def _leg_info(t: dict | None):
        if not t:
            return None
        q = t.get("quotes") or {}
        g = t.get("greeks") or {}
        return {
            "product_id": t.get("product_id"),
            "symbol": t.get("symbol"),
            "strike_price": num(t.get("strike_price")),
            "mark_price": round(num(t.get("mark_price")), 4),
            "best_bid": round(num(q.get("best_bid")), 4) if q.get("best_bid") is not None else None,
            "best_ask": round(num(q.get("best_ask")), 4) if q.get("best_ask") is not None else None,
            "bid_size": num(q.get("bid_size")) if q.get("bid_size") is not None else None,
            "ask_size": num(q.get("ask_size")) if q.get("ask_size") is not None else None,
            "mark_iv": round(num(q.get("mark_iv")) * 100.0, 2) if q.get("mark_iv") is not None else None,
            "delta": round(num(g.get("delta")), 4) if g.get("delta") is not None else None,
            "theta": round(num(g.get("theta")), 4) if g.get("theta") is not None else None,
            "vega": round(num(g.get("vega")), 4) if g.get("vega") is not None else None,
            "oi": round(num(t.get("oi")), 4) if t.get("oi") is not None else None,
            "volume": round(num(t.get("volume")), 4) if t.get("volume") is not None else None,
            "tick_size": num(t.get("tick_size"), 0.01),
            "contract_value": num(t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE),
        }

    atm_summary = None
    if picked:
        call_t, put_t, combined_mark = picked
        ce_info = _leg_info(call_t)
        pe_info = _leg_info(put_t)
        cv = num(call_t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)
        bid_sum = round(((ce_info or {}).get("best_bid") or (ce_info or {}).get("mark_price") or 0) + ((pe_info or {}).get("best_bid") or (pe_info or {}).get("mark_price") or 0), 2)
        fee_per_btc = option_fee_per_btc(spot or 0.0, (ce_info or {}).get("mark_price") or 0.0) + option_fee_per_btc(spot or 0.0, (pe_info or {}).get("mark_price") or 0.0)
        atm_exp = _parse_symbol_expiry(call_t.get("symbol"))
        atm_summary = {
            "expiry_date": atm_exp.isoformat() if atm_exp else None,
            "strike": (ce_info or {}).get("strike_price"),
            "combined_mark_usd": combined_mark,
            "combined_bid_usd": bid_sum,
            "credit_100_lots_usd": round(combined_mark * 100 * cv, 2),
            "est_fee_100_lots_usd": round(fee_per_btc * (100 * cv), 4),
            "call": ce_info,
            "put": pe_info,
        }

    expiries = sorted(
        {
            d.isoformat()
            for t in tickers
            if (d := _parse_symbol_expiry(t.get("symbol")))
        }
    )
    target_exp = (atm_summary or {}).get("expiry_date") or (expiries[0] if expiries else None)
    by_strike: dict[float, dict] = {}
    for t in tickers:
        d = _parse_symbol_expiry(t.get("symbol"))
        if not d or d.isoformat() != target_exp:
            continue
        strike = num(t.get("strike_price"))
        if strike <= 0:
            continue
        row = by_strike.setdefault(strike, {"strike": strike, "call": None, "put": None})
        if str(t.get("symbol") or "").startswith("C-"):
            row["call"] = _leg_info(t)
        elif str(t.get("symbol") or "").startswith("P-"):
            row["put"] = _leg_info(t)
    chain = [by_strike[k] for k in sorted(by_strike)]

    return {
        "symbol": symbol,
        "spot_usd": round(spot, 2) if spot else None,
        "settlement_ist": settle_ist,
        "contract_count": len(tickers),
        "expiries": expiries,
        "active_expiry": target_exp,
        "atm": atm_summary,
        "chain": chain,
        "fetched_at_utc": now_utc.isoformat(),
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
    algo.edited_at = datetime.now(UTC)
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
    algo.disable_tp_on_trailing = payload.disable_tp_on_trailing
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


@router.delete("/{algo_id}")
async def delete_algo(algo_id: int, account: Account, db: Database):
    algo = await _get_owned_algo(db, account, algo_id)
    open_cycle = await db.scalar(
        select(AlgoTradeCycle.id).where(AlgoTradeCycle.algo_id == algo.id, AlgoTradeCycle.status.in_(("open", "paper")))
    )
    if open_cycle is not None:
        # Deleting cascades the cycle rows that scope this algo's legs and stop-loss: never orphan open legs.
        raise HTTPException(409, "This algo has an open trade. Pause it and let it exit (or close the legs) before deleting.")
    await db.delete(algo)
    await db.flush()
    return {"deleted": algo_id}
