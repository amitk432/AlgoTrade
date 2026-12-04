"""Algo Trade execution engine: BTC sideways ATM straddle & portfolio balance trailing stop-loss."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, time, timedelta
from json import dumps, loads
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import desc, select

from app.integrations.delta_exchange.client import (
    DeltaClient,
    public_btc_option_tickers,
    public_btc_spot,
)
from app.models.algo_models import AlgoExecutionLog, AlgoStrategy, AlgoTradeCycle
from app.models.portfolio_models import ActiveTradeSnapshot
from app.models.user_models import User
from app.services.delta_credentials import (
    env_delta_credentials,
    resolve_user_delta_credentials,
)
from app.services.email_notifications import fire_action_email
from app.services.finance_math import DEFAULT_BTC_OPTION_CONTRACT_VALUE
from app.services.portfolio_services import (
    IST,
    _enrich_positions,
    _estimate_positions_roundtrip_fee_usd,
    _num,
    _to_usd,
    close_all_active_positions,
)

logger = logging.getLogger(__name__)


def resolve_algo_sl_tp_usd(algo: AlgoStrategy, positions: list[dict]) -> tuple[float, float]:
    """Resolve combined Stop Loss and Take Profit in USD from percent, points, or usd units.

    For `percent`, computes percentage of each leg's entry premium converted to USD
    (`entry_price * pct / 100 * abs_size * 0.001`). For `points`, converts combined
    premium points (`pts * lots_per_leg * 0.001`) to USD.
    """
    sl_val = float(algo.combined_stop_loss_usd)
    tp_val = float(algo.combined_take_profit_usd)
    sl_unit = getattr(algo, "combined_sl_unit", "usd") or "usd"
    tp_unit = getattr(algo, "combined_tp_unit", "usd") or "usd"
    lots_fallback = float(getattr(algo, "lots_per_leg", 100) or 100)

    def _resolve(val: float, unit: str) -> float:
        if unit == "percent":
            if not positions:
                return val
            total = sum(
                (_num(p.get("entry_price")) * (val / 100.0))
                * (_num(p.get("abs_size")) or lots_fallback)
                * (_num(p.get("contract_value")) or DEFAULT_BTC_OPTION_CONTRACT_VALUE)
                for p in positions
            )
            return round(total, 4) if total > 0 else val
        if unit == "points":
            avg_lots = (
                sum(_num(p.get("abs_size")) or lots_fallback for p in positions) / len(positions)
                if positions
                else lots_fallback
            )
            return round(val * avg_lots * DEFAULT_BTC_OPTION_CONTRACT_VALUE, 4)
        return val

    return _resolve(sl_val, sl_unit), _resolve(tp_val, tp_unit)


def evaluate_trailing_stop_loss(
    *,
    trailing_enabled: bool,
    activate_usd: float,
    offset_usd: float,
    hard_sl_usd: float,
    hard_tp_usd: float,
    peak_pnl_usd: float | None,
    current_pnl_usd: float,
    breakeven_enabled: bool = False,
    breakeven_activate_usd: float = 10.0,
    breakeven_buffer_usd: float = 1.0,
    estimated_fees_usd: float = 0.0,
) -> dict[str, Any]:
    """Evaluate portfolio-level hard SL/TP and trailing stop-loss on combined active P&L.

    Returns:
        {
            "action": "hold" | "close_sl" | "close_tp" | "close_trailing_sl",
            "peak_pnl_usd": float,
            "floor_pnl_usd": float | None,
            "reason": str,
        }
    """
    pnl = round(float(current_pnl_usd), 4)
    new_peak = pnl if peak_pnl_usd is None else max(float(peak_pnl_usd), pnl)
    new_peak = round(new_peak, 4)

    if hard_sl_usd > 0 and pnl <= -abs(hard_sl_usd):
        return {
            "action": "close_sl",
            "peak_pnl_usd": new_peak,
            "floor_pnl_usd": -abs(hard_sl_usd),
            "reason": f"Combined P&L ${pnl:.2f} hit hard stop-loss -${abs(hard_sl_usd):.2f}",
        }

    if hard_tp_usd > 0 and pnl >= abs(hard_tp_usd):
        return {
            "action": "close_tp",
            "peak_pnl_usd": new_peak,
            "floor_pnl_usd": abs(hard_tp_usd),
            "reason": f"Combined P&L ${pnl:.2f} hit take-profit +${abs(hard_tp_usd):.2f}",
        }

    floor: float | None = None
    if breakeven_enabled and new_peak >= breakeven_activate_usd:
        be_floor = round(max(0.0, estimated_fees_usd) + max(0.0, breakeven_buffer_usd), 4)
        floor = be_floor
    if trailing_enabled and offset_usd > 0 and new_peak >= activate_usd:
        trail_floor = round(new_peak - abs(offset_usd), 4)
        floor = trail_floor if floor is None else max(floor, trail_floor)
    if floor is not None and pnl <= floor:
        return {
            "action": "close_trailing_sl",
            "peak_pnl_usd": new_peak,
            "floor_pnl_usd": floor,
            "reason": (
                f"Combined P&L ${pnl:.2f} dropped below {'trailing' if trailing_enabled else 'breakeven'} SL floor ${floor:.2f} "
                f"(peak ${new_peak:.2f})"
            ),
        }

    return {
        "action": "hold",
        "peak_pnl_usd": new_peak,
        "floor_pnl_usd": floor,
        "reason": "Monitoring active trades",
    }


def serialize_algo(algo: AlgoStrategy) -> dict[str, Any]:
    try:
        days = loads(algo.active_days_json or "[0,1,2,3,4,5,6]")
    except ValueError:
        days = [0, 1, 2, 3, 4, 5, 6]
    return {
        "id": algo.id,
        "name": algo.name,
        "strategy_type": algo.strategy_type,
        "is_active": algo.is_active,
        "execution_mode": algo.execution_mode,
        "symbol": algo.symbol,
        "expiry_mode": algo.expiry_mode,
        "entry_time_ist": algo.entry_time_ist,
        "exit_time_ist": algo.exit_time_ist,
        "exit_next_day": algo.exit_next_day,
        "active_days": days,
        "lots_per_leg": algo.lots_per_leg,
        "leverage": getattr(algo, "leverage", 100),
        "margin_mode": getattr(algo, "margin_mode", "portfolio"),
        "sideways_filter_enabled": algo.sideways_filter_enabled,
        "max_spot_move_pct": algo.max_spot_move_pct,
        "min_combined_premium_usd": algo.min_combined_premium_usd,
        "combined_stop_loss_usd": algo.combined_stop_loss_usd,
        "combined_sl_unit": getattr(algo, "combined_sl_unit", "usd"),
        "combined_take_profit_usd": algo.combined_take_profit_usd,
        "combined_tp_unit": getattr(algo, "combined_tp_unit", "usd"),
        "trailing_sl_enabled": algo.trailing_sl_enabled,
        "trailing_sl_activate_usd": algo.trailing_sl_activate_usd,
        "trailing_activate_unit": getattr(algo, "trailing_activate_unit", "usd") or "usd",
        "trailing_sl_offset_usd": algo.trailing_sl_offset_usd,
        "trailing_offset_unit": getattr(algo, "trailing_offset_unit", "usd") or "usd",
        "breakeven_enabled": bool(getattr(algo, "breakeven_enabled", False)),
        "move_sl_to_breakeven_usd": getattr(algo, "move_sl_to_breakeven_usd", 10.0),
        "breakeven_unit": getattr(algo, "breakeven_unit", "usd") or "usd",
        "breakeven_buffer_usd": getattr(algo, "breakeven_buffer_usd", 1.0),
        "trailing_peak_pnl_usd": algo.trailing_peak_pnl_usd,
        "trailing_floor_pnl_usd": algo.trailing_floor_pnl_usd,
        "last_entered_date_ist": algo.last_entered_date_ist,
        "last_run_at": algo.last_run_at.isoformat() if algo.last_run_at else None,
        "last_status": algo.last_status,
        "last_message": algo.last_message,
        "total_runs": algo.total_runs,
        "total_pnl_usd": round(algo.total_pnl_usd, 2),
        "created_at": algo.created_at.isoformat() if algo.created_at else None,
        "updated_at": algo.updated_at.isoformat() if algo.updated_at else None,
    }


def serialize_cycle(cycle: AlgoTradeCycle) -> dict[str, Any]:
    try:
        orders = loads(cycle.orders_json or "[]")
    except ValueError:
        orders = []
    return {
        "id": cycle.id,
        "algo_id": cycle.algo_id,
        "algo_name": cycle.algo_name,
        "mode": cycle.mode,
        "status": cycle.status,
        "leverage": cycle.leverage,
        "margin_mode": cycle.margin_mode,
        "entry_time_utc": cycle.entry_time_utc.isoformat() if cycle.entry_time_utc else None,
        "exit_time_utc": cycle.exit_time_utc.isoformat() if cycle.exit_time_utc else None,
        "entry_spot_usd": cycle.entry_spot_usd,
        "exit_spot_usd": cycle.exit_spot_usd,
        "starting_capital_usd": cycle.starting_capital_usd,
        "ending_capital_usd": cycle.ending_capital_usd,
        "capital_return_pct": cycle.capital_return_pct,
        "call_symbol": cycle.call_symbol,
        "put_symbol": cycle.put_symbol,
        "lots_per_leg": cycle.lots_per_leg,
        "entry_combined_premium_usd": cycle.entry_combined_premium_usd,
        "exit_combined_premium_usd": cycle.exit_combined_premium_usd,
        "orders": orders,
        "gross_pnl_usd": round(cycle.gross_pnl_usd, 2),
        "fees_usd": round(cycle.fees_usd, 2),
        "net_pnl_usd": round(cycle.net_pnl_usd, 2),
        "peak_pnl_usd": round(cycle.peak_pnl_usd, 2) if cycle.peak_pnl_usd is not None else None,
        "close_reason": cycle.close_reason,
    }


async def _add_log(
    db,
    algo: AlgoStrategy,
    event_type: str,
    details: str,
    *,
    btc_spot_usd: float | None = None,
    combined_pnl_usd: float | None = None,
) -> None:
    db.add(
        AlgoExecutionLog(
            algo_id=algo.id,
            owner_key=algo.owner_key,
            event_type=event_type,
            mode=algo.execution_mode,
            btc_spot_usd=btc_spot_usd,
            combined_pnl_usd=combined_pnl_usd,
            details=details,
        )
    )


def _pick_atm_straddle(tickers: list[dict], spot: float) -> tuple[dict, dict, float] | None:
    calls: dict[float, dict] = {}
    puts: dict[float, dict] = {}
    for t in tickers:
        sym = str(t.get("symbol") or "")
        strike = _num(t.get("strike_price"))
        if strike <= 0 or not t.get("product_id"):
            continue
        if sym.startswith("C-"):
            calls[strike] = t
        elif sym.startswith("P-"):
            puts[strike] = t
    common = [k for k in calls if k in puts]
    if not common:
        return None
    atm_strike = min(common, key=lambda k: abs(k - spot))
    call_t, put_t = calls[atm_strike], puts[atm_strike]
    combined = _num(call_t.get("mark_price")) + _num(put_t.get("mark_price"))
    return call_t, put_t, round(combined, 2)


async def _recent_spot_move_pct(db, owner_key: str, live_spot: float | None) -> float:
    since = datetime.now(UTC) - timedelta(hours=2)
    spots = list(
        (
            await db.scalars(
                select(ActiveTradeSnapshot.btc_spot_usd)
                .where(
                    ActiveTradeSnapshot.owner_key == owner_key,
                    ActiveTradeSnapshot.sampled_at >= since,
                    ActiveTradeSnapshot.btc_spot_usd.is_not(None),
                )
                .order_by(ActiveTradeSnapshot.sampled_at.desc())
                .limit(120)
            )
        ).all()
    )
    if live_spot:
        spots.append(live_spot)
    valid = [float(s) for s in spots if s and s > 0]
    if len(valid) < 2:
        return 0.0
    avg = sum(valid) / len(valid)
    return round(((max(valid) - min(valid)) / avg) * 100.0, 3) if avg > 0 else 0.0


def _build_paper_positions(cycle: AlgoTradeCycle, ticker_by_symbol: dict[str, dict]) -> tuple[list[dict], bool]:
    """Reconstruct simulated short option legs for an open paper cycle using live option tickers."""
    try:
        orders = loads(cycle.orders_json or "[]")
    except ValueError:
        orders = []
    entry_legs = [o for o in orders if str(o.get("action") or "").upper() == "ENTRY" and o.get("symbol")]
    if not entry_legs:
        half_prem = round((cycle.entry_combined_premium_usd or 0.0) / 2.0, 2)
        entry_legs = [
            {"symbol": cycle.call_symbol, "size": cycle.lots_per_leg, "price": half_prem},
            {"symbol": cycle.put_symbol, "size": cycle.lots_per_leg, "price": half_prem},
        ]
    raw_positions = []
    any_missing_ticker = False
    for leg in entry_legs:
        sym = str(leg.get("symbol") or "")
        if not sym:
            continue
        t = ticker_by_symbol.get(sym)
        if t is None:
            any_missing_ticker = True
        entry_px = _num(leg.get("price"))
        raw_positions.append(
            {
                "product_id": (t or {}).get("product_id"),
                "product_symbol": sym,
                "size": -abs(int(leg.get("size") or cycle.lots_per_leg or 100)),
                "entry_price": entry_px,
                "mark_price": _num((t or {}).get("mark_price") or entry_px),
                "contract_value": _num((t or {}).get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE),
            }
        )
    enriched = _enrich_positions(raw_positions, ticker_by_symbol)
    all_expired = bool(enriched) and all(p.get("expiry_remaining") == "Expired" for p in enriched)
    return enriched, (any_missing_ticker or all_expired)


def _cycle_positions(cycle: AlgoTradeCycle | None, positions: list[dict]) -> list[dict]:
    """Keep only this cycle's own legs; manual/other positions on the account are not the algo's to manage."""
    if cycle is None:
        return []
    symbols = {cycle.call_symbol, cycle.put_symbol}
    return [p for p in positions if p.get("symbol") in symbols]


def _legs_to_unwind(
    legs: list[tuple[dict, Any]], lots: int, live_positions: list[dict]
) -> list[dict]:
    """Pick legs of a half-done straddle entry to flatten.

    A leg whose order returned is filled. A leg whose order raised may still have filled (timeout after send),
    so it is flattened only if the exchange shows a short on that symbol. Never closes more than our own lots.
    """
    live_short = {p.get("symbol"): abs(_num(p.get("size"))) for p in live_positions if _num(p.get("size")) < 0}
    out = []
    for ticker, res in legs:
        sym = ticker["symbol"]
        qty = lots if not isinstance(res, BaseException) else min(lots, live_short.get(sym, 0))
        if qty > 0:
            out.append({"symbol": sym, "product_id": ticker["product_id"], "size": -qty, "abs_size": qty})
    return out


async def _unwind_failed_entry(client, call_t, put_t, lots, call_res, put_res, ticker_by_symbol) -> list[dict]:
    try:
        live = _enrich_positions(await client.margined_positions(), ticker_by_symbol)
    except Exception:
        logger.exception("Could not fetch positions while unwinding failed straddle entry")
        live = []
    legs = _legs_to_unwind([(call_t, call_res), (put_t, put_res)], lots, live)
    return await close_all_active_positions(client, legs) if legs else []


def _minutes_of_day(hhmm: str) -> int:
    hh, mm = map(int, hhmm.split(":"))
    return hh * 60 + mm


async def evaluate_algo_cycle(
    db,
    algo: AlgoStrategy,
    account=None,
    *,
    force_check: bool = False,
) -> dict[str, Any]:
    """Run one evaluation cycle for an AlgoStrategy: trailing SL on open trades + sideways entry."""
    now_utc = datetime.now(UTC)
    now_ist = now_utc.astimezone(IST)
    today_ist_str = now_ist.date().isoformat()
    algo.last_run_at = now_utc

    now_mins = now_ist.hour * 60 + now_ist.minute
    entry_mins = _minutes_of_day(algo.entry_time_ist)
    try:
        active_days = set(loads(algo.active_days_json or "[0,1,2,3,4,5,6]"))
    except ValueError:
        active_days = set(range(7))
    in_entry_window = (
        now_ist.weekday() in active_days
        and algo.last_entered_date_ist != today_ist_str
        and 0 <= (now_mins - entry_mins) <= 5
    )
    open_cycle = await db.scalar(
        select(AlgoTradeCycle)
        .where(AlgoTradeCycle.algo_id == algo.id, AlgoTradeCycle.status.in_(("open", "paper")))
        .order_by(desc(AlgoTradeCycle.entry_time_utc))
        .limit(1)
    )
    if not force_check and open_cycle is None and not in_entry_window:
        algo.last_status = "waiting_window"
        algo.last_message = f"Waiting for {algo.entry_time_ist} IST entry window."
        await db.flush()
        return {"status": "waiting_window", "message": algo.last_message}

    active_mode = open_cycle.mode if open_cycle is not None else algo.execution_mode
    creds = resolve_user_delta_credentials(account) if active_mode == "live" else None
    client = DeltaClient(*creds) if creds is not None else None

    tickers = await public_btc_option_tickers()
    ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
    spot = next((_num(t.get("spot_price")) for t in tickers if t.get("spot_price")), None)
    if spot is None:
        spot = await public_btc_spot()

    positions: list[dict] = []
    paper_expired = False
    if active_mode == "paper":
        if open_cycle is not None:
            positions, paper_expired = _build_paper_positions(open_cycle, ticker_by_symbol)
    elif client is not None:
        try:
            positions_raw = await client.margined_positions()
            positions = _cycle_positions(open_cycle, _enrich_positions(positions_raw, ticker_by_symbol))
        except (httpx.HTTPError, HTTPException, ValueError, TypeError, KeyError) as exc:
            prev_status = algo.last_status
            algo.last_status = "error"
            algo.last_message = f"Delta positions check failed: {exc}"
            await db.flush()
            if prev_status != "error":
                fire_action_email(
                    account,
                    event_type="ALGO ERROR",
                    title=f"{algo.name} · Exchange Check Error",
                    subtitle=algo.last_message,
                    mode=active_mode.upper(),
                    spot_usd=spot,
                    details={"Algo": algo.name, "Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST"},
                )
            return {"status": "error", "message": algo.last_message}

    # 1. If positions are open, enforce portfolio balance trailing SL / hard SL / TP / exit time
    if positions:
        total_upnl = round(sum(_num(p.get("unrealized_pnl_usd")) for p in positions), 4)
        hard_sl_usd, hard_tp_usd = resolve_algo_sl_tp_usd(algo, positions)
        est_fees_usd = _estimate_positions_roundtrip_fee_usd(positions)
        prev_floor = algo.trailing_floor_pnl_usd
        be_raw = float(getattr(algo, "move_sl_to_breakeven_usd", 10.0) or 10.0)
        be_unit = getattr(algo, "breakeven_unit", "usd") or "usd"
        be_act_usd = round(hard_tp_usd * (be_raw / 100.0), 4) if be_unit == "percent" else be_raw
        tr_act_raw = float(algo.trailing_sl_activate_usd or 0.0)
        tr_act_unit = getattr(algo, "trailing_activate_unit", "usd") or "usd"
        tr_act_usd = round(hard_tp_usd * (tr_act_raw / 100.0), 4) if tr_act_unit == "percent" else tr_act_raw
        tr_off_raw = float(algo.trailing_sl_offset_usd or 0.0)
        tr_off_unit = getattr(algo, "trailing_offset_unit", "usd") or "usd"
        peak_for_off = max(float(algo.trailing_peak_pnl_usd) if algo.trailing_peak_pnl_usd is not None else total_upnl, total_upnl)
        tr_off_usd = (
            round(max(0.0, peak_for_off) * (abs(tr_off_raw) / 100.0), 4)
            if tr_off_unit == "percent"
            else tr_off_raw
        )
        decision = evaluate_trailing_stop_loss(
            trailing_enabled=algo.trailing_sl_enabled,
            activate_usd=tr_act_usd,
            offset_usd=tr_off_usd,
            hard_sl_usd=hard_sl_usd,
            hard_tp_usd=hard_tp_usd,
            peak_pnl_usd=algo.trailing_peak_pnl_usd,
            current_pnl_usd=total_upnl,
            breakeven_enabled=bool(getattr(algo, "breakeven_enabled", False)),
            breakeven_activate_usd=be_act_usd,
            breakeven_buffer_usd=getattr(algo, "breakeven_buffer_usd", 1.0),
            estimated_fees_usd=est_fees_usd,
        )
        algo.trailing_peak_pnl_usd = decision["peak_pnl_usd"]
        algo.trailing_floor_pnl_usd = decision["floor_pnl_usd"]

        exit_mins = _minutes_of_day(algo.exit_time_ist)
        entry_mins = _minutes_of_day(algo.entry_time_ist)
        if open_cycle is not None and open_cycle.entry_time_utc is not None:
            entry_dt = open_cycle.entry_time_utc
            entry_ist = (entry_dt if entry_dt.tzinfo else entry_dt.replace(tzinfo=UTC)).astimezone(IST)
            exit_date = entry_ist.date() + timedelta(days=1 if (algo.exit_next_day or exit_mins <= entry_mins) else 0)
            scheduled_exit_ist = datetime.combine(exit_date, time(exit_mins // 60, exit_mins % 60), IST)
            past_exit = now_ist >= scheduled_exit_ist
        else:
            past_exit = (
                (now_mins >= exit_mins and now_mins <= exit_mins + 5)
                if (not algo.exit_next_day or algo.last_entered_date_ist != today_ist_str)
                else False
            )
            if not algo.exit_next_day and exit_mins > entry_mins and now_mins >= exit_mins:
                past_exit = True

        action = decision["action"]
        if action == "hold" and (past_exit or paper_expired):
            action = "close_time"
            if paper_expired:
                decision["reason"] = f"Option contract expired/settled for paper cycle at P&L ${total_upnl:.2f}"
            else:
                decision["reason"] = f"Scheduled exit window {algo.exit_time_ist} IST reached at P&L ${total_upnl:.2f}"

        if action != "hold" and (active_mode == "paper" or (active_mode == "live" and client is not None)):
            end_bal: float | None = None
            if active_mode == "live" and client is not None:
                closed = await close_all_active_positions(client, positions)
                try:
                    bals = await client.wallet_balances()
                    end_bal = round(
                        sum(_to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD")) for b in bals),
                        2,
                    )
                except (httpx.HTTPError, HTTPException, ValueError, TypeError) as exc:
                    logger.debug("Could not fetch ending balance after algo exit: %s", exc)
            else:
                closed = [
                    {
                        "symbol": p.get("symbol"),
                        "order": {
                            "id": f"PAPER-EXIT-{idx + 1}",
                            "side": "buy" if _num(p.get("size")) < 0 else "sell",
                            "size": abs(int(_num(p.get("size")))),
                            "price": round(_num(p.get("mark_price")), 2),
                            "state": "closed",
                        },
                    }
                    for idx, p in enumerate(positions)
                ]
            if open_cycle is None:
                open_cycle = await db.scalar(
                    select(AlgoTradeCycle)
                    .where(AlgoTradeCycle.algo_id == algo.id, AlgoTradeCycle.status.in_(("open", "paper")))
                    .order_by(desc(AlgoTradeCycle.entry_time_utc))
                    .limit(1)
                )
            net_pnl_val = round(total_upnl - est_fees_usd, 2) if active_mode == "paper" else round(total_upnl, 2)
            if open_cycle is not None:
                try:
                    existing_orders = loads(open_cycle.orders_json or "[]")
                except ValueError:
                    existing_orders = []
                for c in closed:
                    ord_obj = c.get("order") or {}
                    existing_orders.append(
                        {
                            "action": "EXIT",
                            "symbol": c.get("symbol"),
                            "order_id": ord_obj.get("id"),
                            "side": ord_obj.get("side"),
                            "size": ord_obj.get("size"),
                            "price": ord_obj.get("price"),
                            "status": ord_obj.get("state") or "closed",
                            "time_utc": now_utc.isoformat(),
                        }
                    )
                open_cycle.status = "closed"
                open_cycle.exit_time_utc = now_utc
                open_cycle.exit_spot_usd = round(spot, 2) if spot else None
                open_cycle.exit_combined_premium_usd = round(sum(_num(p.get("mark_price")) for p in positions), 2)
                open_cycle.gross_pnl_usd = round(total_upnl, 2)
                open_cycle.fees_usd = round(est_fees_usd, 2)
                open_cycle.net_pnl_usd = net_pnl_val
                open_cycle.peak_pnl_usd = decision["peak_pnl_usd"]
                open_cycle.close_reason = decision["reason"][:256]
                open_cycle.orders_json = dumps(existing_orders, default=str)
                start_cap = open_cycle.starting_capital_usd
                if active_mode == "paper" and start_cap is None:
                    start_cap = 100.0
                    open_cycle.starting_capital_usd = start_cap
                open_cycle.ending_capital_usd = end_bal if end_bal is not None else (
                    round(start_cap + net_pnl_val, 2) if start_cap is not None else None
                )
                if start_cap and start_cap > 0:
                    open_cycle.capital_return_pct = round((net_pnl_val / start_cap) * 100.0, 2)
            algo.trailing_peak_pnl_usd = None
            algo.trailing_floor_pnl_usd = None
            algo.total_pnl_usd = round(algo.total_pnl_usd + net_pnl_val, 2)
            algo.last_status = action
            algo.last_message = f"[{active_mode.upper()}] {decision['reason']} — closed {len(closed)}/{len(positions)} positions."
            await _add_log(
                db,
                algo,
                action,
                algo.last_message,
                btc_spot_usd=spot,
                combined_pnl_usd=total_upnl,
            )
            await db.flush()
            exit_event_map = {
                "close_sl": "STOP LOSS HIT",
                "close_tp": "TAKE PROFIT HIT",
                "close_trailing_sl": "TRAILING SL HIT",
                "close_time": "SCHEDULED EXIT",
            }
            combined_entry_px = round(sum(_num(p.get("entry_price")) for p in positions), 2)
            combined_mark_px = round(sum(_num(p.get("mark_price")) for p in positions), 2)
            exit_details = {
                "Algo": algo.name,
                "Closed Positions": f"{len(closed)}/{len(positions)}",
                "Symbols": ", ".join(str(c.get("symbol") or "") for c in closed) or "None",
                "Current P&L at Hit": f"{'+' if total_upnl >= 0 else '-'}${abs(total_upnl):.2f}",
                "Reason": decision["reason"],
            }
            if decision["peak_pnl_usd"] is not None:
                pk = float(decision["peak_pnl_usd"])
                exit_details["Peak P&L"] = f"{'+' if pk >= 0 else '-'}${abs(pk):.2f}"
            if decision["floor_pnl_usd"] is not None:
                fl = float(decision["floor_pnl_usd"])
                exit_details["Locked Floor"] = f"{'+' if fl >= 0 else '-'}${abs(fl):.2f}"
            if action == "close_trailing_sl" and decision["peak_pnl_usd"] is not None:
                act_desc = (
                    f"{tr_act_raw:g}% of TP (+${tr_act_usd:.2f})"
                    if tr_act_unit == "percent"
                    else f"+${tr_act_usd:.2f}"
                )
                off_desc = (
                    f"{tr_off_raw:g}% of Peak (-${tr_off_usd:.2f})"
                    if tr_off_unit == "percent"
                    else f"-${tr_off_usd:.2f}"
                )
                pk = float(decision["peak_pnl_usd"])
                fl = float(decision["floor_pnl_usd"] or 0.0)
                exit_details["Trailing SL Calculation"] = f"Peak +${pk:.2f} {off_desc} = +${fl:.2f} (Activated at {act_desc})"
            if combined_entry_px > 0:
                exit_details["Price at Hit"] = f"Combined Entry ${combined_entry_px:,.2f} → Mark at Hit ${combined_mark_px:,.2f}"
            fire_action_email(
                account,
                event_type=exit_event_map.get(action, "POSITION CLOSED"),
                title=f"{algo.name} · {exit_event_map.get(action, action).title()}",
                subtitle=algo.last_message,
                mode=active_mode.upper(),
                pnl_usd=total_upnl,
                fees_usd=est_fees_usd,
                peak_pnl_usd=decision["peak_pnl_usd"],
                floor_pnl_usd=decision["floor_pnl_usd"],
                spot_usd=spot,
                positions=positions,
                details=exit_details,
            )
            return {"status": action, "message": algo.last_message}

        if prev_floor is None and decision["floor_pnl_usd"] is not None:
            fire_action_email(
                account,
                event_type="TRAILING SL ACTIVE" if algo.trailing_sl_enabled else "BREAKEVEN LOCKED",
                title=f"{algo.name} · Profit Floor Locked",
                subtitle=f"Open P&L reached +${total_upnl:.2f}, locking protective floor at +${decision['floor_pnl_usd']:.2f}.",
                mode=active_mode.upper(),
                pnl_usd=total_upnl,
                fees_usd=est_fees_usd,
                peak_pnl_usd=decision["peak_pnl_usd"],
                floor_pnl_usd=decision["floor_pnl_usd"],
                spot_usd=spot,
                positions=positions,
                details={
                    "Algo": algo.name,
                    "Open Positions": len(positions),
                    "Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST",
                },
            )

        if open_cycle is not None:
            mtm_net = round(total_upnl - est_fees_usd, 2) if active_mode == "paper" else round(total_upnl, 2)
            open_cycle.gross_pnl_usd = round(total_upnl, 2)
            open_cycle.fees_usd = round(est_fees_usd, 2)
            open_cycle.net_pnl_usd = mtm_net
            open_cycle.peak_pnl_usd = decision["peak_pnl_usd"]
            open_cycle.exit_combined_premium_usd = round(sum(_num(p.get("mark_price")) for p in positions), 2)
            if active_mode == "paper":
                if open_cycle.starting_capital_usd is None:
                    open_cycle.starting_capital_usd = 100.0
                open_cycle.ending_capital_usd = round(open_cycle.starting_capital_usd + mtm_net, 2)
                if open_cycle.starting_capital_usd > 0:
                    open_cycle.capital_return_pct = round((mtm_net / open_cycle.starting_capital_usd) * 100.0, 2)

        algo.last_status = "monitoring"
        algo.last_message = (
            f"[{active_mode.upper()}] Open P&L ${total_upnl:.2f} · Peak ${decision['peak_pnl_usd']:.2f}"
            + (f" · Trail Floor ${decision['floor_pnl_usd']:.2f}" if decision["floor_pnl_usd"] is not None else "")
        )
        await db.flush()
        return {"status": "monitoring", "message": algo.last_message}

    # No open positions -> clear trailing state
    algo.trailing_peak_pnl_usd = None
    algo.trailing_floor_pnl_usd = None

    # 2. Entry check
    try:
        active_days = loads(algo.active_days_json or "[0,1,2,3,4,5,6]")
    except ValueError:
        active_days = [0, 1, 2, 3, 4, 5, 6]

    now_mins = now_ist.hour * 60 + now_ist.minute
    entry_mins = _minutes_of_day(algo.entry_time_ist)
    in_entry_window = abs(now_mins - entry_mins) <= 5

    if not force_check and (now_ist.weekday() not in active_days or not in_entry_window):
        algo.last_status = "waiting_window"
        algo.last_message = f"Waiting for {algo.entry_time_ist} IST entry window (BTC ${spot:,.0f})" if spot else "Waiting for entry window"
        await db.flush()
        return {"status": "waiting_window", "message": algo.last_message}

    if not force_check and algo.last_entered_date_ist == today_ist_str:
        algo.last_status = "entered_today"
        algo.last_message = f"Already entered on {today_ist_str} IST."
        await db.flush()
        return {"status": "entered_today", "message": algo.last_message}

    # Sideways filter
    move_pct = await _recent_spot_move_pct(db, algo.owner_key, spot)
    if algo.sideways_filter_enabled and move_pct > algo.max_spot_move_pct:
        algo.last_status = "skipped_not_sideways"
        algo.last_message = f"Skipped: BTC moved {move_pct:.2f}% > sideways limit {algo.max_spot_move_pct:.2f}%."
        await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
        await db.flush()
        return {"status": "skipped_not_sideways", "message": algo.last_message}

    if spot is None:
        algo.last_status = "error"
        algo.last_message = "BTC spot unavailable for ATM straddle selection."
        await db.flush()
        return {"status": "error", "message": algo.last_message}

    picked = _pick_atm_straddle(tickers, spot)
    if picked is None:
        algo.last_status = "error"
        algo.last_message = "No matching ATM Call & Put pair found on Delta Exchange."
        await db.flush()
        return {"status": "error", "message": algo.last_message}

    call_t, put_t, combined_prem = picked
    if combined_prem < algo.min_combined_premium_usd:
        algo.last_status = "skipped_low_premium"
        algo.last_message = f"Skipped: ATM straddle ${combined_prem:.2f} < min ${algo.min_combined_premium_usd:.2f}."
        await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
        await db.flush()
        return {"status": "skipped_low_premium", "message": algo.last_message}

    start_capital: float | None = None
    entry_orders: list[dict[str, Any]] = []
    if algo.execution_mode == "live":
        if client is None:
            algo.last_status = "error"
            algo.last_message = "Live mode requires an active Delta Exchange API key."
            await _add_log(db, algo, "error", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "error", "message": algo.last_message}
        try:
            bals = await client.wallet_balances()
            start_capital = round(
                sum(_to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD")) for b in bals),
                2,
            )
        except (httpx.HTTPError, HTTPException, ValueError, TypeError):
            start_capital = None
        lev = getattr(algo, "leverage", 100)
        await asyncio.gather(
            client.set_leverage(int(call_t["product_id"]), lev),
            client.set_leverage(int(put_t["product_id"]), lev),
        )
        call_res, put_res = await asyncio.gather(
            client.place_order(
                {
                    "product_id": int(call_t["product_id"]),
                    "side": "sell",
                    "size": algo.lots_per_leg,
                    "order_type": "market_order",
                }
            ),
            client.place_order(
                {
                    "product_id": int(put_t["product_id"]),
                    "side": "sell",
                    "size": algo.lots_per_leg,
                    "order_type": "market_order",
                }
            ),
            return_exceptions=True,
        )
        if isinstance(call_res, BaseException) or isinstance(put_res, BaseException):
            unwound = await _unwind_failed_entry(client, call_t, put_t, algo.lots_per_leg, call_res, put_res, ticker_by_symbol)
            # One attempt per day: never re-fire market orders every tick after a failed entry.
            algo.last_entered_date_ist = today_ist_str
            algo.last_status = "error"
            algo.last_message = (
                f"Straddle entry failed (CALL: {'ok' if not isinstance(call_res, BaseException) else call_res}; "
                f"PUT: {'ok' if not isinstance(put_res, BaseException) else put_res}). "
                f"Unwound {len(unwound)} leg(s): {', '.join(u['symbol'] for u in unwound) or 'none'}. "
                "Verify positions on Delta."
            )[:500]
            await _add_log(db, algo, "error", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            fire_action_email(
                account,
                event_type="ALGO ERROR",
                title=f"{algo.name} · Entry Failed",
                subtitle=algo.last_message,
                mode="LIVE",
                spot_usd=spot,
                details={"Algo": algo.name, "Call": call_t["symbol"], "Put": put_t["symbol"]},
            )
            return {"status": "error", "message": algo.last_message}
        entry_orders = [
            {"action": "ENTRY", "leg": "CALL", "symbol": call_t["symbol"], "side": "sell", "size": algo.lots_per_leg, "price": _num(call_t.get("mark_price")), "order_id": (call_res or {}).get("id"), "time_utc": now_utc.isoformat()},
            {"action": "ENTRY", "leg": "PUT", "symbol": put_t["symbol"], "side": "sell", "size": algo.lots_per_leg, "price": _num(put_t.get("mark_price")), "order_id": (put_res or {}).get("id"), "time_utc": now_utc.isoformat()},
        ]
    else:
        default_cap = _num(getattr(account, "default_capital_usd", "100") if account is not None else "100", 100.0)
        start_capital = round(default_cap if default_cap > 0 else 100.0, 2)
        entry_orders = [
            {"action": "ENTRY", "leg": "CALL", "symbol": call_t["symbol"], "side": "sell", "size": algo.lots_per_leg, "price": _num(call_t.get("mark_price")), "order_id": "PAPER-CE", "time_utc": now_utc.isoformat()},
            {"action": "ENTRY", "leg": "PUT", "symbol": put_t["symbol"], "side": "sell", "size": algo.lots_per_leg, "price": _num(put_t.get("mark_price")), "order_id": "PAPER-PE", "time_utc": now_utc.isoformat()},
        ]

    db.add(
        AlgoTradeCycle(
            algo_id=algo.id,
            algo_name=algo.name,
            owner_key=algo.owner_key,
            mode=algo.execution_mode,
            status="open",
            leverage=getattr(algo, "leverage", 100),
            margin_mode=getattr(algo, "margin_mode", "portfolio"),
            entry_time_utc=now_utc,
            entry_spot_usd=round(spot, 2) if spot else None,
            starting_capital_usd=start_capital,
            ending_capital_usd=start_capital if algo.execution_mode == "paper" else None,
            capital_return_pct=0.0 if algo.execution_mode == "paper" else None,
            call_symbol=call_t["symbol"],
            put_symbol=put_t["symbol"],
            lots_per_leg=algo.lots_per_leg,
            entry_combined_premium_usd=combined_prem,
            orders_json=dumps(entry_orders, default=str),
        )
    )

    algo.last_entered_date_ist = today_ist_str
    algo.total_runs += 1
    algo.last_status = "entered"
    algo.last_message = (
        f"[{algo.execution_mode.upper()}] Sold ATM straddle {call_t['symbol']} + {put_t['symbol']} "
        f"({algo.lots_per_leg} lots/leg, combined ${combined_prem:.2f}, BTC move {move_pct:.2f}%)"
    )
    await _add_log(db, algo, "entered", algo.last_message, btc_spot_usd=spot, combined_pnl_usd=0.0)
    await db.flush()

    entry_ist_str = now_ist.strftime("%d-%b-%Y %H:%M IST")
    raw_entry_positions = [
        {
            "product_id": t.get("product_id"),
            "product_symbol": t["symbol"],
            "size": -abs(int(algo.lots_per_leg)),
            "entry_price": _num(t.get("mark_price")),
            "mark_price": _num(t.get("mark_price")),
            "contract_value": _num(t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE),
        }
        for t in (call_t, put_t)
    ]
    entry_positions = _enrich_positions(
        raw_entry_positions,
        {call_t["symbol"]: call_t, put_t["symbol"]: put_t},
    )
    for ep in entry_positions:
        ep["entry_time_ist"] = entry_ist_str
        ep["entry_spot_usd"] = round(spot, 2) if spot else None
        ep["unrealized_pnl_usd"] = 0.0
    est_fees = _estimate_positions_roundtrip_fee_usd(entry_positions)
    hard_sl_usd, hard_tp_usd = resolve_algo_sl_tp_usd(algo, entry_positions)
    combined_credit_usd = round(combined_prem * algo.lots_per_leg * DEFAULT_BTC_OPTION_CONTRACT_VALUE, 2)

    fire_action_email(
        account,
        event_type="STRADDLE EXECUTED",
        title=f"{algo.name} · ATM Straddle Entered",
        subtitle=algo.last_message,
        mode=algo.execution_mode.upper(),
        pnl_usd=0.0,
        fees_usd=est_fees,
        peak_pnl_usd=0.0,
        floor_pnl_usd=-abs(hard_sl_usd) if hard_sl_usd else None,
        spot_usd=spot,
        positions=entry_positions,
        details={
            "Algo": algo.name,
            "Call Leg": call_t["symbol"],
            "Put Leg": put_t["symbol"],
            "Lots Per Leg": algo.lots_per_leg,
            "Leverage": f"{getattr(algo, 'leverage', 100)}x",
            "Combined Credit": f"${combined_credit_usd:,.2f} ({combined_prem:.2f} pts)",
            "Hard SL / TP": f"-${abs(hard_sl_usd):,.2f} / +${abs(hard_tp_usd):,.2f}",
            "Starting Capital": f"${start_capital:,.2f}" if start_capital is not None else "—",
            "Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST",
        },
    )
    return {"status": "entered", "message": algo.last_message}


TICK_CONCURRENCY = 8


async def _run_one_algo(algo_id: int) -> bool:
    from app.db.database import LOCK_ALGO, sessions, try_xact_lock

    async with sessions.begin() as db:
        # Guards double entry when a slow tick overlaps the next one (entered-today is only visible on commit).
        if not await try_xact_lock(db, LOCK_ALGO, algo_id):
            return False
        algo = await db.get(AlgoStrategy, algo_id)
        if algo is None or not algo.is_active:
            return False
        account = await db.get(User, algo.user_id) if algo.user_id is not None else None
        if account is None and algo.execution_mode == "live" and (
            algo.owner_key != "operator" or env_delta_credentials() is None
        ):
            return False
        try:
            await evaluate_algo_cycle(db, algo, account)
        except Exception:
            # Commit whatever was recorded (e.g. a placed order's cycle row) rather than roll it back.
            logger.warning("Algo cycle failed for algo_id=%s", algo_id, exc_info=True)
            return False
        return True


async def run_active_algos_tick() -> int:
    """Periodic worker pass: every active algo concurrently, each in its own transaction."""
    from app.db.database import sessions

    async with sessions() as db:
        algo_ids = list((await db.scalars(select(AlgoStrategy.id).where(AlgoStrategy.is_active.is_(True)))).all())
    sem = asyncio.Semaphore(TICK_CONCURRENCY)

    async def guarded(algo_id: int) -> bool:
        async with sem:
            try:
                return await _run_one_algo(algo_id)
            except Exception:
                logger.warning("Algo tick failed for algo_id=%s", algo_id, exc_info=True)
                return False

    return sum(await asyncio.gather(*(guarded(i) for i in algo_ids)))
