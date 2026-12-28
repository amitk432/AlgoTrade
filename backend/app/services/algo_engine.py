"""Algo Trade execution engine: BTC sideways ATM straddle & portfolio balance trailing stop-loss."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from json import dumps, loads
from time import monotonic
from typing import Any
from uuid import uuid4

import httpx
from fastapi import HTTPException
from sqlalchemy import desc, or_, select, update

from app.core.config import settings
from app.integrations.delta_exchange.client import (
    DeltaClient,
    public_btc_option_tickers,
    public_btc_spot,
    public_l2_orderbook,
    public_max_leverage,
    public_option_tickers,
    public_settlement_price,
    public_spot_history_move_pct,
    public_xaut_spot,
    streamed_leg_tickers,
)
from app.integrations.delta_exchange.ws_feed import (
    market_feed,
    subscribe_market_symbols,
)
from app.models.algo_models import AlgoExecutionLog, AlgoStrategy, AlgoTradeCycle
from app.models.portfolio_models import ActiveTradeSnapshot
from app.models.user_models import User
from app.services.algo_fills import apply_reconciliation, reconcile_fills
from app.services.delta_credentials import (
    env_delta_credentials,
    resolve_user_delta_credentials,
)
from app.services.email_notifications import _event_label, fire_action_email
from app.services.finance_math import (
    DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    book_exit_price,
    mark_pnl,
    option_fee_per_btc,
)
from app.services.finance_math import option_exit_price as _option_exit_price
from app.services.lot_balancer import (
    AutoLotSizingResult,
    calculate_auto_straddle_lots,
    clamp_lots_to_depth,
    expected_leg_lots,
    split_total_lots,
)
from app.services.portfolio_services import (
    IST,
    _enrich_positions,
    _estimate_positions_roundtrip_fee_usd,
    _num,
    _to_usd,
    client_order_id,
    close_all_active_positions,
)
from app.services.trading_permissions import LIVE, permission_for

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
    disable_tp_on_trailing: bool = False,
    tp_pnl_usd: float | None = None,
    locked_floor_usd: float | None = None,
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

    trailing_triggered = trailing_enabled and offset_usd > 0 and new_peak >= activate_usd
    tp_enabled = hard_tp_usd > 0 and not (disable_tp_on_trailing and trailing_triggered)
    if hard_sl_usd > 0 and pnl <= -abs(hard_sl_usd):
        return {
            "action": "close_sl",
            "peak_pnl_usd": new_peak,
            "floor_pnl_usd": -abs(hard_sl_usd),
            "active_rule": "hard_sl",
            "breakeven_superseded": False,
            "tp_enabled": tp_enabled,
            "reason": f"Combined P&L ${pnl:.2f} hit hard stop-loss -${abs(hard_sl_usd):.2f}",
        }

    tp_pnl = max(pnl, round(float(tp_pnl_usd), 4)) if tp_pnl_usd is not None else pnl
    if tp_enabled and tp_pnl >= abs(hard_tp_usd):
        return {
            "action": "close_tp",
            "peak_pnl_usd": new_peak,
            "floor_pnl_usd": abs(hard_tp_usd),
            "active_rule": "take_profit",
            "breakeven_superseded": False,
            "tp_enabled": tp_enabled,
            "reason": f"Combined P&L ${tp_pnl:.2f} hit take-profit +${abs(hard_tp_usd):.2f}",
        }

    floor: float | None = None
    active_rule: str | None = None
    breakeven_superseded = False
    be_floor: float | None = None
    be_level = round(max(0.0, estimated_fees_usd) + max(0.0, breakeven_buffer_usd), 4)
    # A stop the trade has never been above would close it at once, at a loss after fees. Once locked it
    # stays locked, because estimated fees can grow past the peak while the trade falls.
    be_reached = new_peak > be_level or (locked_floor_usd or 0.0) > 0
    if breakeven_enabled and new_peak >= breakeven_activate_usd and be_reached:
        be_floor = be_level
        floor = be_floor
        active_rule = "breakeven"
    if trailing_triggered:
        trail_floor = round(new_peak - abs(offset_usd), 4)
        if floor is None or trail_floor >= floor:
            if be_floor is not None:
                breakeven_superseded = True
            floor = trail_floor
            active_rule = "trailing"
    if floor is not None and pnl <= floor:
        rule_label = "trailing" if active_rule == "trailing" else "breakeven"
        return {
            "action": "close_trailing_sl",
            "peak_pnl_usd": new_peak,
            "floor_pnl_usd": floor,
            "active_rule": active_rule,
            "breakeven_superseded": breakeven_superseded,
            "tp_enabled": tp_enabled,
            "reason": (
                f"Combined P&L ${pnl:.2f} dropped below {rule_label} SL floor ${floor:.2f} "
                f"(peak ${new_peak:.2f})"
            ),
        }

    return {
        "action": "hold",
        "peak_pnl_usd": new_peak,
        "floor_pnl_usd": floor,
        "active_rule": active_rule,
        "breakeven_superseded": breakeven_superseded,
        "tp_enabled": tp_enabled,
        "reason": "Monitoring active trades",
    }


TP_MIN_EXECUTABLE_RATIO = 0.8


def _mark_pnl_usd(positions: list[dict]) -> float:
    return sum(
        _to_usd(
            mark_pnl(_num(p.get("entry_price")), _num(p.get("mark_price")), _num(p.get("size")),
                     _num(p.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)),
            str(p.get("settlement_asset") or "USD"),
        )
        for p in positions
    )


def take_profit_pnl(positions: list[dict], quoted_pnl: float, executable_pnl: float, tp_usd: float) -> float:
    """P&L to compare with the take-profit.

    Stops use the pessimistic executable value, but wide asks near expiry kept take-profit from firing while Delta
    showed a mark P&L well past it. So a mark-price hit also counts, provided closing now still banks most of the
    target (never on a mark that cannot be traded).
    """
    mark_pnl_usd = _mark_pnl_usd(positions)
    if tp_usd > 0 and mark_pnl_usd >= tp_usd and executable_pnl >= tp_usd * TP_MIN_EXECUTABLE_RATIO:
        return round(max(quoted_pnl, mark_pnl_usd), 4)
    return quoted_pnl


SPIKE_HOLD_SECONDS = 5.0
_SPIKE_SINCE: dict[int, float] = {}  # cycle_id -> when its stop was first breached by the buy-back price alone


def spike_guard(mode: str, cycle_id: int, decision: dict[str, Any], positions: list[dict], now: float) -> dict[str, Any]:
    """Paper only: ride out a brief ask spike (cycle #243) when the mark price has not reached the stop.

    Closes at once when the mark confirms the stop or is missing, and after SPIKE_HOLD_SECONDS in any case.
    """
    stop_hit = decision["action"] in ("close_sl", "close_trailing_sl")
    if (
        mode == "paper"
        and stop_hit
        and all(_num(p.get("mark_price")) > 0 for p in positions)
        and _mark_pnl_usd(positions) > decision["floor_pnl_usd"]
        and now - _SPIKE_SINCE.setdefault(cycle_id, now) < SPIKE_HOLD_SECONDS
    ):
        held = {**decision, "action": "hold", "reason": f"Spike protection: {decision['reason']}, but mark price has not"}
        return {**held, "active_rule": None, "floor_pnl_usd": None} if decision["action"] == "close_sl" else held
    _SPIKE_SINCE.pop(cycle_id, None)
    return decision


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
        "call_moneyness": getattr(algo, "call_moneyness", "atm") or "atm",
        "put_moneyness": getattr(algo, "put_moneyness", "atm") or "atm",
        "entry_time_ist": algo.entry_time_ist,
        "exit_time_ist": algo.exit_time_ist,
        "exit_next_day": algo.exit_time_ist <= algo.entry_time_ist,
        "active_days": days,
        "lots_per_leg": algo.lots_per_leg,
        "sizing_mode": getattr(algo, "sizing_mode", None) or ("balanced" if getattr(algo, "normalize_lots_enabled", False) else "fixed"),
        "capital_allocation_pct": float(getattr(algo, "capital_allocation_pct", 75.0) if getattr(algo, "capital_allocation_pct", None) is not None else 75.0),
        "margin_buffer_pct": float(getattr(algo, "margin_buffer_pct", 5.0) if getattr(algo, "margin_buffer_pct", None) is not None else 5.0),
        "virtual_capital_usd": float(getattr(algo, "virtual_capital_usd", 1000.0) if getattr(algo, "virtual_capital_usd", None) is not None else 1000.0),
        "capital_ceiling_usd": float(algo.capital_ceiling_usd) if getattr(algo, "capital_ceiling_usd", None) is not None else None,
        "max_total_lots": int(algo.max_total_lots) if getattr(algo, "max_total_lots", None) is not None else None,
        "max_sl_risk_pct": float(algo.max_sl_risk_pct) if getattr(algo, "max_sl_risk_pct", None) is not None else None,
        "clamp_to_bid_depth": bool(getattr(algo, "clamp_to_bid_depth", False)),
        "normalize_lots_enabled": bool(getattr(algo, "normalize_lots_enabled", True)),
        "total_lots": int(getattr(algo, "total_lots", None) or (algo.lots_per_leg * 2)),
        "normalize_price_source": getattr(algo, "normalize_price_source", "mark") or "mark",
        "leverage": getattr(algo, "leverage", 100),
        "max_leverage_cap": int(algo.max_leverage_cap) if getattr(algo, "max_leverage_cap", None) is not None else None,
        "sideways_filter_enabled": algo.sideways_filter_enabled,
        "max_spot_move_pct": algo.max_spot_move_pct,
        "prem_diff_filter_enabled": bool(getattr(algo, "prem_diff_filter_enabled", False)),
        "max_prem_diff_pct": float(getattr(algo, "max_prem_diff_pct", 10.0) or 10.0),
        "prem_diff_scan_before_minutes": int(getattr(algo, "prem_diff_scan_before_minutes", 30) or 30),
        "prem_diff_enter_on_timeout": bool(getattr(algo, "prem_diff_enter_on_timeout", False)),
        "prem_diff_price_source": getattr(algo, "prem_diff_price_source", "mark") or "mark",
        "combined_prem_filter_enabled": bool(getattr(algo, "combined_prem_filter_enabled", False) or (algo.min_combined_premium_usd or 0) > 0),
        "min_combined_premium_usd": algo.min_combined_premium_usd,
        "max_combined_premium_usd": getattr(algo, "max_combined_premium_usd", None),
        "combined_stop_loss_usd": algo.combined_stop_loss_usd,
        "combined_sl_unit": getattr(algo, "combined_sl_unit", "usd"),
        "combined_take_profit_usd": algo.combined_take_profit_usd,
        "combined_tp_unit": getattr(algo, "combined_tp_unit", "usd"),
        "trailing_sl_enabled": algo.trailing_sl_enabled,
        "trailing_sl_activate_usd": algo.trailing_sl_activate_usd,
        "trailing_activate_unit": getattr(algo, "trailing_activate_unit", "usd") or "usd",
        "trailing_sl_offset_usd": algo.trailing_sl_offset_usd,
        "trailing_offset_unit": getattr(algo, "trailing_offset_unit", "usd") or "usd",
        "disable_tp_on_trailing": bool(getattr(algo, "disable_tp_on_trailing", False)),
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
        "edited_at": edited.isoformat() if (edited := getattr(algo, "edited_at", None) or algo.created_at) else None,
    }


_LOADED: Any = object()


def serialize_cycle(cycle: AlgoTradeCycle, *, rules: dict | None = _LOADED) -> dict[str, Any]:
    """Pass `rules` when exit_thresholds was deferred, so it is not read from the row."""
    if rules is _LOADED:
        rules = getattr(cycle, "exit_thresholds", None)
    try:
        orders = loads(cycle.orders_json or "[]")
    except ValueError:
        orders = []
    orders = [{k: v for k, v in o.items() if k != "order_uid"} for o in orders]  # UUIDs stay in the backend
    return {
        "id": cycle.id,
        "algo_id": cycle.algo_id,
        "algo_name": cycle.algo_name,
        "mode": cycle.mode,
        "status": cycle.status,
        "leverage": cycle.leverage,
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
        "call_lots": int(getattr(cycle, "call_lots", None) or cycle.lots_per_leg),
        "put_lots": int(getattr(cycle, "put_lots", None) or cycle.lots_per_leg),
        "entry_combined_premium_usd": cycle.entry_combined_premium_usd,
        "exit_combined_premium_usd": cycle.exit_combined_premium_usd,
        "orders": orders,
        "gross_pnl_usd": round(cycle.gross_pnl_usd, 2),
        "fees_usd": round(cycle.fees_usd, 2),
        "net_pnl_usd": round(cycle.net_pnl_usd, 2),
        "peak_pnl_usd": round(cycle.peak_pnl_usd, 2) if cycle.peak_pnl_usd is not None else None,
        "close_reason": cycle.close_reason,
        "exit_thresholds": {k: v for k, v in (rules or {}).items() if k != "samples"} or None,
        "entry_settings": getattr(cycle, "entry_settings", None),
        "pnl_basis": "actual_fills" if cycle.mode == "live" and orders and all(o.get("fill_id") for o in orders) else "estimated",
    }


async def _add_log(
    db,
    algo: AlgoStrategy,
    event_type: str,
    details: str,
    *,
    btc_spot_usd: float | None = None,
    combined_pnl_usd: float | None = None,
    cycle: AlgoTradeCycle | None = None,
) -> None:
    db.add(
        AlgoExecutionLog(
            trade_uid=getattr(cycle, "trade_uid", None),
            algo_id=algo.id,
            owner_key=algo.owner_key,
            event_type=event_type,
            mode=algo.execution_mode,
            btc_spot_usd=btc_spot_usd,
            combined_pnl_usd=combined_pnl_usd,
            details=details,
        )
    )


DELTA_SETTLEMENT_UTC = time(12, 0)  # BTC options settle 17:30 IST
GOLD_SETTLEMENT_UTC = time(16, 0)  # XAUT options settle 21:30 IST
MIN_TIME_TO_SETTLEMENT = timedelta(minutes=10)


def settlement_utc_for(asset: str = "BTC") -> time:
    return GOLD_SETTLEMENT_UTC if (asset or "BTC").upper() == "XAUT" else DELTA_SETTLEMENT_UTC


def _target_expiry(tickers: list[dict], expiry_mode: str, now_utc: datetime, asset: str = "BTC"):
    """Pick ONE expiry for the straddle per the algo's expiry_mode; never one about to settle."""
    from app.services.portfolio_services import _parse_symbol_expiry

    settle_t = settlement_utc_for(asset)
    live = sorted(
        {
            d
            for t in tickers
            if (d := _parse_symbol_expiry(t.get("symbol")))
            and datetime.combine(d, settle_t, UTC) - now_utc > MIN_TIME_TO_SETTLEMENT
        }
    )
    if not live:
        return None
    if expiry_mode == "next_day":
        return next((d for d in live if d > now_utc.date()), None)
    if expiry_mode == "weekly":
        return next((d for d in live if d.weekday() == 4), None)  # Delta weeklies expire Friday
    return live[0]


def _pick_atm_straddle(
    tickers: list[dict],
    spot: float,
    expiry_mode: str = "daily",
    now_utc: datetime | None = None,
    asset: str = "BTC",
    call_moneyness: str = "atm",
    put_moneyness: str = "atm",
) -> tuple[dict, dict, float] | None:
    """ATM call + put of the SAME expiry. Keying by strike alone mixed expiries (e.g. daily call + quarterly put)."""
    from app.services.portfolio_services import _parse_symbol_expiry

    expiry = _target_expiry(tickers, expiry_mode, now_utc or datetime.now(UTC), asset=asset)
    if expiry is None:
        return None
    calls: dict[float, dict] = {}
    puts: dict[float, dict] = {}
    for t in tickers:
        sym = str(t.get("symbol") or "")
        strike = _num(t.get("strike_price"))
        if strike <= 0 or not t.get("product_id") or _parse_symbol_expiry(sym) != expiry:
            continue
        if sym.startswith("C-"):
            calls[strike] = t
        elif sym.startswith("P-"):
            puts[strike] = t
    common = [k for k in calls if k in puts]
    if not common:
        return None
    from app.services.option_moneyness import select_leg_strike

    atm_strike = min(common, key=lambda k: abs(k - spot))
    call_strike = select_leg_strike(calls.keys(), atm_strike, spot, call_moneyness, is_call=True)
    put_strike = select_leg_strike(puts.keys(), atm_strike, spot, put_moneyness, is_call=False)
    if call_strike is None or put_strike is None:
        return None
    call_t, put_t = calls[call_strike], puts[put_strike]
    combined = _num(call_t.get("mark_price")) + _num(put_t.get("mark_price"))
    return call_t, put_t, round(combined, 2)


async def _recent_spot_move_pct(db, owner_key: str, live_spot: float | None, asset: str = "BTC") -> float:
    if (asset or "BTC").upper() == "XAUT":
        move = await public_spot_history_move_pct(".DEXAUTUSD", lookback_minutes=120)
        return move if move is not None else 0.0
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
        entry_px = _num(leg.get("price"))
        if t is None:
            # Settled contracts leave the chain: value them at their payoff, never at the entry price.
            any_missing_ticker = True
            t = _settled_ticker(sym, ticker_by_symbol)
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
    if any_missing_ticker and not all_expired:
        return [], False  # a live contract briefly missing from the feed is not an expiry
    return enriched, all_expired


def _settled_ticker(symbol: str, ticker_by_symbol: dict[str, dict]) -> dict:
    """Synthetic ticker marking an option at intrinsic value on the current spot."""
    spot = next((_num(t.get("spot_price")) for t in ticker_by_symbol.values() if t.get("spot_price")), 0.0)
    parts = symbol.split("-")
    strike = _num(parts[2]) if len(parts) == 4 else 0.0
    if spot <= 0 or strike <= 0:
        return {}
    payoff = max(0.0, spot - strike) if parts[0] == "C" else max(0.0, strike - spot)
    return {"mark_price": max(payoff, 0.0001), "spot_price": spot}  # 0 would read as "no price"


EXIT_RETRY_AFTER = timedelta(seconds=5)
RECONCILE_FILLS_MAX_AGE = 3.0  # an exit's last fill must not wait out the 60s history cache before P&L is final
EXIT_REJECTED_PAUSE_SECONDS = 1.0  # retrying a rejected exit every tick would burn the quota other stops need
_EXIT_REJECTED_AT: dict[int, float] = {}


def _exit_paused(cycle) -> bool:
    return monotonic() - _EXIT_REJECTED_AT.get(cycle.id, float("-inf")) < EXIT_REJECTED_PAUSE_SECONDS


def _note_exit_result(cycle, *, rejected: bool) -> None:
    if rejected:
        _EXIT_REJECTED_AT[cycle.id] = monotonic()
    else:
        _EXIT_REJECTED_AT.pop(cycle.id, None)


def _recorded_exits(cycle) -> list[dict]:
    """Exit orders Delta accepted for this cycle. Persisted, so a pending exit survives restarts and API errors."""
    try:
        orders = loads(cycle.orders_json or "[]")
    except ValueError:
        return []
    return [o for o in orders if isinstance(o, dict) and o.get("action") == "EXIT" and o.get("order_id")]


async def _exit_progress(client, cycle, positions: list[dict], now_utc: datetime) -> tuple[list[dict], bool]:
    """Once an exit has been sent, return (legs that still need a close order, whether to keep waiting).

    An accepted order is not a fill: a market order can be cancelled part-filled on a thin book. Without a resend
    the leg stayed open with every stop suspended.
    """
    exits = _recorded_exits(cycle)
    if not exits:
        return [], False

    async def lookup(sent: list[dict]) -> list[dict] | None:
        try:
            return await asyncio.gather(*(client.order_by_id(o["order_id"]) for o in sent))
        except (httpx.HTTPError, HTTPException):
            return None

    # Legs past the retry delay are looked up together, so one slow answer does not hold up the other leg.
    ready: dict[str, list[dict]] = {}
    for symbol in {str(p.get("symbol") or "") for p in positions}:
        sent = [o for o in exits if o.get("symbol") == symbol]
        if sent and now_utc - max(datetime.fromisoformat(o["time_utc"]) for o in sent) >= EXIT_RETRY_AFTER:
            ready[symbol] = sent
    found = dict(zip(ready, await asyncio.gather(*(lookup(sent) for sent in ready.values())), strict=True))
    due: list[dict] = []
    waiting = False
    for p in positions:
        symbol = str(p.get("symbol") or "")
        sent = [o for o in exits if o.get("symbol") == symbol]
        remaining = expected_leg_lots(cycle, symbol)
        if sent:
            results = found.get(symbol)  # None: too soon to ask, or the lookup failed
            if results is None:
                waiting = True
                continue
            if any(r.get("state") in ("open", "pending") for r in results):
                waiting = True
                continue
            # Size what is left from the orders, not the account: the rest may be a manual position.
            filled = [_filled_lots(r, 10**9) for r in results]
            if None in filled:
                waiting = True
                continue
            remaining -= sum(filled)
        size = min(remaining, abs(_num(p.get("size"))))
        if size > 0:
            due.append({**p, "size": -size, "abs_size": size})
    return due, waiting


async def _resend_exit(db, algo, cycle, client, due: list[dict], now_utc: datetime, spot) -> dict[str, Any]:
    if _exit_paused(cycle):
        return {"status": "exit_failed", "message": algo.last_message}
    submitted = await close_all_active_positions(client, due, tag=f"dr{cycle.id}-x")
    _note_exit_result(cycle, rejected=len(submitted) < len(due))
    record_live_exit_orders(cycle, submitted, now_utc)
    failed = len(due) - len(submitted)
    prev_status = algo.last_status
    algo.last_status = "exit_failed" if failed else "exit_pending"
    algo.last_message = (
        f"[LIVE] {cycle.close_reason or 'Exit'} — resent close orders for {len(submitted)}/{len(due)} unfilled leg(s)."
    )[:500]
    if submitted or prev_status != "exit_failed":
        await _add_log(db, algo, "error" if failed else "exit_retry", algo.last_message, btc_spot_usd=spot, cycle=cycle)
    await db.flush()
    return {"status": algo.last_status, "message": algo.last_message}


async def _exit_books(positions: list[dict], *, live: bool) -> dict[str, dict]:
    """Order books for valuing an exit. Live trades fall back to REST; paper uses the free stream only."""
    symbols = [str(p["symbol"]) for p in positions if p.get("symbol")]
    if not live:
        books = [market_feed().fresh_l2_orderbook(s, max_age=2.0) for s in symbols]
    else:
        books = await asyncio.gather(*(public_l2_orderbook(s) for s in symbols), return_exceptions=True)
    return {s: b for s, b in zip(symbols, books, strict=True) if isinstance(b, dict)}


async def _settlements(cycle, now_utc: datetime) -> dict[str, tuple[float, datetime]]:
    """Official payoff of each expired leg, so a cycle held to expiry can be closed exactly."""
    from app.services.portfolio_services import (
        _parse_symbol_expiry,
        _symbol_settlement_utc,
    )

    out = {}
    for symbol in (cycle.call_symbol, cycle.put_symbol):
        expiry = _parse_symbol_expiry(symbol)
        settled_at = datetime.combine(expiry, _symbol_settlement_utc(symbol), UTC) if expiry else None
        if settled_at is None or now_utc < settled_at:
            continue
        price = await public_settlement_price(symbol)
        if price is not None:
            out[symbol] = (price, settled_at)
    return out


def _cycle_positions(cycle: AlgoTradeCycle | None, positions: list[dict]) -> list[dict]:
    """Keep only this cycle's own legs; manual/other positions on the account are not the algo's to manage."""
    if cycle is None:
        return []
    symbols = {cycle.call_symbol, cycle.put_symbol}
    out = []
    try:
        entries = {o["symbol"]: o["price"] for o in loads(cycle.orders_json or "[]") if o.get("action") == "ENTRY" and o.get("price") is not None}
    except (ValueError, AttributeError, KeyError, TypeError):
        entries = {}
    for p in positions:
        sym = str(p.get("symbol") or "")
        if sym not in symbols:
            continue
        lots = expected_leg_lots(cycle, sym) or None
        size = _num(p.get("size"))
        if lots and abs(size) > lots:
            # Same strike also held manually or by another algo: this cycle owns (and may close) only its lots.
            ratio = lots / abs(size)
            p = {
                **p,
                "size": lots if size > 0 else -lots,
                "abs_size": lots,
                "unrealized_pnl_usd": round(_num(p.get("unrealized_pnl_usd")) * ratio, 4),
                **(
                    {"realizable_pnl_usd": round(_num(p["realizable_pnl_usd"]) * ratio, 4)}
                    if "realizable_pnl_usd" in p
                    else {}
                ),
            }
        if p["symbol"] in entries and p.get("exit_price") is not None:
            entry_price = _num(entries[p["symbol"]])
            pnl = mark_pnl(entry_price, _num(p["exit_price"]), _num(p["size"]), _num(p.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE))
            p = {**p, "entry_price": entry_price, "unrealized_pnl_usd": round(_to_usd(pnl, str(p.get("settlement_asset") or "USD")), 4), "entry_spot_usd": cycle.entry_spot_usd}
        out.append(p)
    return out


def _leg_outcome(res: Any, lots: int) -> str:
    if isinstance(res, dict) and res.get("not_sent"):
        return "not sent (first leg did not fully fill)"
    filled = _filled_lots(res, lots)
    if filled is None:
        return str(res) if isinstance(res, BaseException) else "fill unverified"
    reason = res.get("cancellation_reason") if isinstance(res, dict) else None
    return f"filled {filled}/{lots} at market" + (f" ({str(reason).replace('_', ' ')})" if reason else "")


def _bid_depth(book: dict | None) -> float:
    """Available sell-side execution quantity across all positive-priced bids."""
    return sum(
        max(0.0, _num(level.get("size")))
        for level in (book or {}).get("buy") or []
        if _num(level.get("price") if level.get("price") is not None else level.get("limit_price")) > 0
    )


def _filled_lots(res: Any, lots: int) -> int | None:
    """Return the filled quantity only when Delta reports a valid order size and fill evidence."""
    if not isinstance(res, dict):
        return None
    try:
        size = Decimal(str(res.get("size")))
        unfilled_raw = res.get("unfilled_size")
        if unfilled_raw in (None, "") and res.get("state") == "closed":
            unfilled_raw = 0
        unfilled = Decimal(str(unfilled_raw))
    except InvalidOperation:
        return None
    if not size.is_finite() or not unfilled.is_finite() or not 0 <= unfilled <= size <= lots:
        return None
    if size != size.to_integral_value() or unfilled != unfilled.to_integral_value():
        return None
    return int(size - unfilled)


async def _resolve_entry_fill(client, response: Any, order_id: str, lots: int) -> Any:
    if _filled_lots(response, lots) is not None:
        return response
    # A transport failure or incomplete acknowledgement can conceal an executed IOC.
    # Look up the same order without submitting it again.
    if isinstance(response, HTTPException) and response.status_code == 422:
        return response
    try:
        order = await client.order_by_client_id(order_id)
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        return response
    return order if _filled_lots(order, lots) is not None else response


def _legs_to_unwind(
    legs: list[tuple[dict, Any]], lots: int | tuple[int, int], live_positions: list[dict], before_positions: list[dict],
) -> list[dict]:
    """Close confirmed fills or the increase in short lots since the entry was sent."""
    live_short = {p.get("symbol"): abs(_num(p.get("size"))) for p in live_positions if _num(p.get("size")) < 0}
    before_short = {p.get("symbol"): abs(_num(p.get("size"))) for p in before_positions if _num(p.get("size")) < 0}
    out = []
    for idx, (ticker, res) in enumerate(legs):
        target_lots = lots[idx] if isinstance(lots, tuple) else lots
        sym = ticker["symbol"]
        filled = _filled_lots(res, target_lots)
        qty = filled if filled is not None else min(target_lots, live_short.get(sym, 0) - before_short.get(sym, 0))
        if qty > 0:
            out.append({"symbol": sym, "product_id": ticker["product_id"], "size": -qty, "abs_size": qty})
    return out


async def _unwind_failed_entry(
    client, call_t, put_t, lots, call_res, put_res, ticker_by_symbol, before_positions, *, tag=None,
) -> tuple[list[dict], list[dict], bool]:
    try:
        live = _enrich_positions(await client.margined_positions(), ticker_by_symbol)
        checked_positions = True
    except Exception:
        logger.exception("Could not fetch positions while unwinding failed straddle entry")
        live = []
        checked_positions = False
    legs = _legs_to_unwind([(call_t, call_res), (put_t, put_res)], lots, live, before_positions)
    submitted = await close_all_active_positions(client, legs, tag=tag) if legs else []
    return legs, submitted, checked_positions


async def _entry_leverage(algo, call_t, put_t) -> tuple[int, int]:
    """Max leverage Delta allows for each leg now, clamped by the algo's optional cap."""
    fallback = int(getattr(algo, "leverage", 100) or 100)
    got = await asyncio.gather(public_max_leverage(call_t["symbol"]), public_max_leverage(put_t["symbol"]))
    ce_lev = got[0] or fallback
    pe_lev = got[1] or fallback
    cap = getattr(algo, "max_leverage_cap", None)
    if cap is not None and int(cap) > 0:
        ce_lev = min(ce_lev, int(cap))
        pe_lev = min(pe_lev, int(cap))
    return (max(1, ce_lev), max(1, pe_lev))


def _algo_sizing_mode(algo) -> str:
    mode = getattr(algo, "sizing_mode", None)
    if mode in ("fixed", "balanced", "auto_pct"):
        return mode
    return "balanced" if getattr(algo, "normalize_lots_enabled", False) else "fixed"


def _auto_size_for_algo(
    algo,
    call_t: dict,
    put_t: dict,
    spot: float,
    *,
    capital_usd: float,
    levs: tuple[int, int],
    is_paper: bool,
) -> AutoLotSizingResult:
    source = getattr(algo, "normalize_price_source", "mark") or "mark"
    ce_prem = _ticker_prem_for_balance(call_t, source) or _num(call_t.get("mark_price"))
    pe_prem = _ticker_prem_for_balance(put_t, source) or _num(put_t.get("mark_price"))
    cv_ce = _num(call_t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)
    cv_pe = _num(put_t.get("contract_value"), cv_ce)
    cap_pct = float(getattr(algo, "capital_allocation_pct", 75.0) if getattr(algo, "capital_allocation_pct", None) is not None else 75.0)
    buf_pct = float(getattr(algo, "margin_buffer_pct", 5.0) if getattr(algo, "margin_buffer_pct", None) is not None else 5.0)
    ceiling = None if is_paper else getattr(algo, "capital_ceiling_usd", None)
    return calculate_auto_straddle_lots(
        capital_usd=capital_usd,
        capital_pct=cap_pct,
        buffer_pct=buf_pct,
        spot=spot,
        ce_mark=ce_prem,
        pe_mark=pe_prem,
        ce_lev=levs[0],
        pe_lev=levs[1],
        contract_value_ce=cv_ce,
        contract_value_pe=cv_pe,
        normalize_equal_premium=bool(getattr(algo, "normalize_lots_enabled", False)),
        capital_ceiling_usd=ceiling,
        max_total_lots=getattr(algo, "max_total_lots", None),
        sl_value=float(getattr(algo, "combined_stop_loss_usd", 50.0) or 50.0),
        sl_unit=getattr(algo, "combined_sl_unit", "percent") or "percent",
        max_sl_risk_pct=getattr(algo, "max_sl_risk_pct", None),
    )


def _format_auto_sizing_log(res: AutoLotSizingResult, depth_clamped: bool = False) -> str:
    caps = f" · caps: {', '.join(res.capped_by)}" if res.capped_by else ""
    clamp = " · clamped to L2 bid depth" if depth_clamped else ""
    split = "equal-prem" if res.normalize_equal_premium else "equal-qty"
    return (
        f"Auto {res.capital_pct:g}% of ${res.effective_capital_usd:,.2f} (buf {res.buffer_pct:g}%=${res.buffer_reserved_usd:,.2f}, "
        f"lev {res.ce_lev}/{res.pe_lev}x, {split}) → {res.ce_lots} CE / {res.pe_lots} PE "
        f"(margin ${res.est_margin_usd:,.2f} + RT fees ${res.est_roundtrip_fees_usd:,.2f}, "
        f"SL ${res.est_sl_loss_usd:,.2f} = {res.sl_risk_pct_of_capital:.1f}%){caps}{clamp}"
    )


def _leverage_label(levs: tuple[int, int]) -> str:
    return f"{levs[0]}x (max)" if levs[0] == levs[1] else f"CALL {levs[0]}x / PUT {levs[1]}x (max)"


ENTRY_SETTINGS = (
    "entry_time_ist", "exit_time_ist",
    "combined_stop_loss_usd", "combined_sl_unit", "combined_take_profit_usd", "combined_tp_unit",
    "trailing_sl_enabled", "trailing_sl_activate_usd", "trailing_activate_unit",
    "trailing_sl_offset_usd", "trailing_offset_unit", "disable_tp_on_trailing",
    "breakeven_enabled", "move_sl_to_breakeven_usd", "breakeven_unit", "breakeven_buffer_usd",
)


def _new_cycle(
    algo, call_t, put_t, combined_prem, spot, now_utc, start_capital,
    *, orders, leverage, call_lots: int | None = None, put_lots: int | None = None,
) -> AlgoTradeCycle:
    paper = algo.execution_mode == "paper"
    c_lots = int(call_lots) if call_lots is not None else int(algo.lots_per_leg)
    p_lots = int(put_lots) if put_lots is not None else int(algo.lots_per_leg)
    return AlgoTradeCycle(
        trade_uid=str(uuid4()),  # set here, not at flush, so the entry log can carry it
        algo_id=algo.id,
        algo_name=algo.name,
        owner_key=algo.owner_key,
        mode=algo.execution_mode,
        status="open",
        leverage=min(leverage),
        entry_time_utc=now_utc,
        entry_spot_usd=round(spot, 2) if spot else None,
        starting_capital_usd=start_capital,
        ending_capital_usd=start_capital if paper else None,
        capital_return_pct=0.0 if paper else None,
        call_symbol=call_t["symbol"],
        put_symbol=put_t["symbol"],
        lots_per_leg=max(c_lots, p_lots) if c_lots != p_lots else c_lots,
        call_lots=c_lots,
        put_lots=p_lots,
        entry_combined_premium_usd=combined_prem,
        orders_json=dumps(orders, default=str),
        entry_settings={key: getattr(algo, key, None) for key in ENTRY_SETTINGS},
    )


def _resolve_algo_leg_lots(algo, call_t: dict, put_t: dict) -> tuple[int, int]:
    """Compute (call_lots, put_lots) using equal-premium total-lots split when the algo has it switched on."""
    if not getattr(algo, "normalize_lots_enabled", False):
        eq = int(algo.lots_per_leg)
        return eq, eq
    total = int(getattr(algo, "total_lots", None) or (int(algo.lots_per_leg) * 2))
    source = getattr(algo, "normalize_price_source", "mark") or "mark"
    ce_prem = _ticker_prem_for_balance(call_t, source)
    pe_prem = _ticker_prem_for_balance(put_t, source)
    cv = _num(call_t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)
    if ce_prem > 0 and pe_prem > 0 and total >= 2:
        res = split_total_lots(total, ce_prem, pe_prem, contract_value=cv)
        return res.ce_lots, res.pe_lots
    eq = max(1, total // 2)
    return eq, total - eq


def _sell_fill_price(ticker: dict, order: dict | None = None) -> float:
    """Entry price actually received selling one leg: Delta's average_fill_price for a live order,
    else the best bid (what a market sell gets, used for paper), else mark."""
    filled = _num((order or {}).get("average_fill_price"))
    if filled > 0:
        return filled
    return _option_exit_price(1, _num(ticker.get("mark_price")), ticker.get("quotes"))


async def _commit_entry_intent(
    algo, call_t, put_t, combined_prem, spot, now_utc, start_capital, leverage,
    *, call_lots: int | None = None, put_lots: int | None = None,
) -> int:
    """Insert the open cycle in its own committed transaction (FK key-share lock is compatible with the caller's
    pending UPDATE of the algo row, so this cannot deadlock against the evaluating transaction)."""
    from app.db.database import sessions

    async with sessions.begin() as tx:
        cycle = _new_cycle(
            algo, call_t, put_t, combined_prem, spot, now_utc, start_capital,
            orders=[], leverage=leverage, call_lots=call_lots, put_lots=put_lots,
        )
        tx.add(cycle)
        await tx.flush()
        return cycle.id


RECONCILE_GRACE = timedelta(minutes=2)  # entry fills visible in positions well within this


def _is_orphaned_live_cycle(cycle, active_mode, client, now_utc) -> bool:
    """True for an open live cycle, older than the grace period, whose legs a successful positions fetch
    no longer shows (the caller only gets here with no positions for the cycle)."""
    if cycle is None or cycle.status != "open" or active_mode != "live" or client is None:
        return False
    entered = cycle.entry_time_utc
    if entered.tzinfo is None:
        entered = entered.replace(tzinfo=UTC)
    return now_utc - entered > RECONCILE_GRACE


def prem_diff_pct(call_prem: float, put_prem: float) -> float | None:
    """Symmetric percentage difference between Call and Put leg premiums."""
    if call_prem <= 0 or put_prem <= 0:
        return None
    low = min(call_prem, put_prem)
    return abs(call_prem - put_prem) / low * 100.0


def _ticker_prem_for_balance(ticker: dict, source: str = "mark") -> float:
    q = ticker.get("quotes") or {}
    bid = _num(q.get("best_bid"))
    mark = _num(ticker.get("mark_price"))
    if source == "bid":
        return bid if bid > 0 else mark
    return mark if mark > 0 else bid


def _prem_scan_state(now_mins: int, entry_mins: int, scan_before: int) -> tuple[bool, bool]:
    """Return (in_scan_window, is_at_entry_deadline), supporting midnight wrap."""
    mins_before = (entry_mins - now_mins) % 1440
    in_scan = 0 <= mins_before <= max(0, scan_before)
    return in_scan, now_mins == entry_mins


def _is_entry_moment_valid(algo: AlgoStrategy, now_ist: datetime, today_ist_str: str) -> bool:
    if not getattr(algo, "prem_diff_filter_enabled", False):
        return now_ist.strftime("%Y-%m-%d %H:%M") == f"{today_ist_str} {algo.entry_time_ist}"
    entry_mins = _minutes_of_day(algo.entry_time_ist)
    now_mins = now_ist.hour * 60 + now_ist.minute
    scan_before = int(getattr(algo, "prem_diff_scan_before_minutes", 30) or 0)
    in_scan, _ = _prem_scan_state(now_mins, entry_mins, scan_before)
    return in_scan


def _email_prem_imbalance(account, algo, call_t: dict, put_t: dict, call_prem: float, put_prem: float, diff_pct: float | None) -> None:
    max_pct = float(getattr(algo, "max_prem_diff_pct", 10.0) or 10.0)
    scan_before = int(getattr(algo, "prem_diff_scan_before_minutes", 30) or 0)
    diff_label = f"{diff_pct:.2f}%" if diff_pct is not None else "unavailable"
    fire_action_email(
        account,
        event_type="ALGO SKIPPED",
        title=f"{algo.name} · Entry skipped (leg imbalance {diff_label})",
        subtitle=(
            f"Scanned for {scan_before}m before {algo.entry_time_ist} IST every 5s. "
            f"Call ${call_prem:,.2f} vs Put ${put_prem:,.2f} ({diff_label}) exceeded max {max_pct:.2f}%."
        ),
        mode=algo.execution_mode.upper(),
        details={
            "Algo": algo.name,
            "Call": f"{call_t.get('symbol', 'CE')} @ ${call_prem:,.2f}",
            "Put": f"{put_t.get('symbol', 'PE')} @ ${put_prem:,.2f}",
            "Leg difference": f"{diff_label} (max {max_pct:.2f}%)",
            "Scan window": f"{scan_before} min before {algo.entry_time_ist} IST (5s interval)",
            "Action": "Skipped today (enter-on-timeout unchecked)",
        },
    )


def _minutes_of_day(hhmm: str) -> int:
    hh, mm = map(int, hhmm.split(":"))
    return hh * 60 + mm


def record_live_exit_orders(cycle: AlgoTradeCycle, submitted: list[dict], now_utc: datetime) -> None:
    """Preserve exchange order IDs for reconciliation after positions become flat."""
    try:
        recorded = loads(cycle.orders_json or "[]")
    except ValueError:
        recorded = []
    if not isinstance(recorded, list):
        recorded = []
    for item in submitted:
        order = item.get("order") or {}
        recorded.append({
            "action": "EXIT", "symbol": item["symbol"], "order_id": order.get("id"), "order_uid": str(uuid4()),
            "side": order.get("side"), "size": order.get("size"), "price": order.get("price"),
            "time_utc": now_utc.isoformat(), "status": "submitted",
        })
    cycle.orders_json = dumps(recorded, default=str)


async def evaluate_algo_cycle(
    db,
    algo: AlgoStrategy,
    account=None,
    *,
    force_check: bool = False,
    manual_close_cycle_id: int | None = None,
) -> dict[str, Any]:
    """Run one evaluation cycle for an AlgoStrategy: trailing SL on open trades + sideways entry."""
    if settings.app_mode == "backtesting":
        return {"status": "disabled", "message": "Execution is disabled on the research server."}
    if getattr(algo, "strategy_type", None) == "delta_neutral":
        from app.delta_neutral.service import evaluate
        return await evaluate(db, algo, account, force_check=force_check)
    now_utc = datetime.now(UTC)
    now_ist = now_utc.astimezone(IST)
    today_ist_str = now_ist.date().isoformat()
    last_run_at = algo.last_run_at
    if last_run_at is not None and last_run_at.tzinfo is None:
        last_run_at = last_run_at.replace(tzinfo=UTC)
    prev_last_run_at = last_run_at
    stale_heartbeat = last_run_at is None or (now_utc - last_run_at).total_seconds() >= 60

    now_mins = now_ist.hour * 60 + now_ist.minute
    entry_mins = _minutes_of_day(algo.entry_time_ist)
    try:
        active_days = set(loads(algo.active_days_json or "[0,1,2,3,4,5,6]"))
    except ValueError:
        active_days = set(range(7))
    in_entry_window = (
        now_ist.weekday() in active_days
        and algo.last_entered_date_ist != today_ist_str
        and _is_entry_moment_valid(algo, now_ist, today_ist_str)
    )
    open_cycle = await db.scalar(
        select(AlgoTradeCycle)
        .where(AlgoTradeCycle.algo_id == algo.id, AlgoTradeCycle.status.in_(("open", "paper")))
        .order_by(desc(AlgoTradeCycle.entry_time_utc))
        .limit(1)
    )
    manual_close = manual_close_cycle_id is not None
    if manual_close and (open_cycle is None or open_cycle.id != manual_close_cycle_id):
        raise HTTPException(409, "This cycle is no longer open.")
    if not force_check and open_cycle is None and not in_entry_window:
        expected_msg = f"Waiting for {algo.entry_time_ist} IST entry window."
        if algo.last_status != "waiting_window" or algo.last_message != expected_msg or stale_heartbeat:
            algo.last_run_at = now_utc
            algo.last_status = "waiting_window"
            algo.last_message = expected_msg
            await db.flush()
        return {"status": "waiting_window", "message": expected_msg}

    algo.last_run_at = now_utc

    active_mode = open_cycle.mode if open_cycle is not None else algo.execution_mode
    asset = (getattr(algo, "symbol", "BTC") or "BTC").upper()
    creds = resolve_user_delta_credentials(account) if active_mode == "live" else None
    client = DeltaClient(*creds, permission=permission_for(account)) if creds is not None else None
    if manual_close and active_mode == "live" and client is None:
        raise HTTPException(400, "Connect Delta credentials to close this live cycle.")
    if open_cycle is not None:
        subscribe_market_symbols((open_cycle.call_symbol, open_cycle.put_symbol))

    # An open trade only needs its two legs: read them from the stream and skip the full-chain download.
    def streamed() -> list[dict] | None:
        return streamed_leg_tickers(asset, (open_cycle.call_symbol, open_cycle.put_symbol)) if open_cycle is not None else None

    async def read_chain() -> list[dict]:
        return await (public_btc_option_tickers() if asset == "BTC" else public_option_tickers(asset))

    async def read_positions() -> list[dict]:
        if active_mode != "live" or client is None:
            return []
        monitoring = open_cycle is not None and not manual_close
        return await (client.monitored_positions() if monitoring else client.margined_positions())

    async def read_quotes() -> list[dict] | None:
        return None if streamed() is not None else await read_chain()

    # Both at once, then the stream is read last, so a stop is never judged on prices older than the positions call.
    positions_raw, chain = await asyncio.gather(read_positions(), read_quotes(), return_exceptions=True)
    if isinstance(chain, BaseException):
        raise chain
    tickers = streamed() or chain or await read_chain()
    ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
    spot = next((_num(t.get("spot_price")) for t in tickers if t.get("spot_price")), None)
    if spot is None:
        spot = await (public_xaut_spot() if asset == "XAUT" else public_btc_spot())

    positions: list[dict] = []
    live_positions: list[dict] = []
    paper_expired = False
    if active_mode == "paper":
        if open_cycle is not None:
            if manual_close and any(symbol not in ticker_by_symbol for symbol in (open_cycle.call_symbol, open_cycle.put_symbol)):
                raise HTTPException(409, "Current option quotes are unavailable. Retry when market data is available.")
            positions, paper_expired = _build_paper_positions(open_cycle, ticker_by_symbol)
            if not positions:
                algo.last_message = "[PAPER] Option quotes briefly unavailable; retrying."
                return {"status": "quotes_unavailable", "message": algo.last_message}
    elif client is not None:
        try:
            if isinstance(positions_raw, BaseException):
                raise positions_raw
            live_positions = _enrich_positions(positions_raw, ticker_by_symbol)
            positions = _cycle_positions(open_cycle, live_positions)
        except (httpx.HTTPError, HTTPException, ValueError, TypeError, KeyError) as exc:
            prev_status = algo.last_status
            algo.last_status = "error"
            algo.last_message = f"Delta positions check failed: {exc}"
            await db.flush()
            if prev_status != "error":
                fire_action_email(
                    account,
                    event_type="ALGO ERROR",
                    title=f"{algo.name} · Exchange check error",
                    subtitle=algo.last_message,
                    mode=active_mode.upper(),
                    spot_usd=spot,
                    details={"Algo": algo.name, "Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST"},
                )
            return {"status": "error", "message": algo.last_message}

    if active_mode == "live" and open_cycle is not None and positions and not manual_close:
        due, waiting = await _exit_progress(client, open_cycle, positions, now_utc)
        if due:
            return await _resend_exit(db, algo, open_cycle, client, due, now_utc, spot)
        if waiting:
            algo.last_status = "exit_pending"
            return {"status": "exit_pending", "message": "Awaiting exchange fill confirmation"}
        if _recorded_exits(open_cycle):
            # Every leg's exit filled. Anything still showing is feed lag or exposure this cycle does not own.
            positions = []
    if manual_close and active_mode == "live" and positions:
        symbols = (open_cycle.call_symbol, open_cycle.put_symbol)
        if any(p.get("symbol") in symbols and not -expected_leg_lots(open_cycle, str(p.get("symbol") or "")) <= _num(p.get("size")) < 0 for p in live_positions):
            raise HTTPException(409, "Shared or reversed live exposure detected. Close the intended position from Portfolio.")
    if active_mode == "live" and open_cycle is not None and positions and not manual_close:
        expected = {open_cycle.call_symbol, open_cycle.put_symbol}
        complete = all(
            any(p.get("symbol") == symbol and _num(p.get("size")) == -expected_leg_lots(open_cycle, symbol) for p in positions)
            for symbol in expected
        )
        if not complete:
            # A manually closed/reduced leg invalidates combined risk thresholds.
            # Leave the remaining position under the user's manual control.
            message = "A leg was closed or reduced outside the strategy. Combined algo exits suspended; manage remaining legs in Portfolio."
            if algo.last_status != "manual_intervention":
                await _add_log(db, algo, "manual_intervention", message, btc_spot_usd=spot, cycle=open_cycle)
            algo.last_status = "manual_intervention"
            open_cycle.close_reason = ("Manual leg intervention: " + message)[:256]
            algo.last_message = message
            await db.flush()
            return {"status": "manual_intervention", "message": message}
        if (open_cycle.close_reason or "").startswith("Manual leg intervention"):
            open_cycle.close_reason = None  # both legs are back at full size, so combined exits apply again

    # 1. If positions are open, enforce portfolio balance trailing SL / hard SL / TP / exit time
    if positions:
        total_upnl = round(sum(_num(p.get("unrealized_pnl_usd")) for p in positions), 4)
        # Walk streamed WS L2 book depth in memory when available so thin asks trigger exits before slippage compounds.
        realizable_sum = 0.0
        books = await _exit_books(positions, live=active_mode == "live")
        for p in positions:
            sym = str(p.get("symbol") or "")
            pos_pnl = _num(p.get("unrealized_pnl_usd"))
            ws_book = books.get(sym)
            if ws_book is not None:
                walked_px = book_exit_price(_num(p.get("size")), ws_book)
                if walked_px is not None:
                    walked_pnl = mark_pnl(
                        _num(p.get("entry_price")),
                        walked_px,
                        _num(p.get("size")),
                        _num(p.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE),
                    )
                    pos_pnl = round(_to_usd(walked_pnl, str(p.get("settlement_asset") or "USD")), 4)
            realizable_sum += pos_pnl
        eval_upnl = round(min(total_upnl, realizable_sum), 4)
        hard_sl_usd, hard_tp_usd = resolve_algo_sl_tp_usd(algo, positions)
        tp_pnl = take_profit_pnl(positions, total_upnl, eval_upnl, hard_tp_usd)
        est_fees_usd = _estimate_positions_roundtrip_fee_usd(positions)
        prev_peak = algo.trailing_peak_pnl_usd
        prev_floor = algo.trailing_floor_pnl_usd
        be_raw_val = getattr(algo, "move_sl_to_breakeven_usd", None)
        be_raw = float(be_raw_val) if be_raw_val is not None else 10.0
        be_unit = getattr(algo, "breakeven_unit", "usd") or "usd"
        be_act_usd = round(hard_tp_usd * (be_raw / 100.0), 4) if be_unit == "percent" else be_raw
        tr_act_raw = float(algo.trailing_sl_activate_usd if algo.trailing_sl_activate_usd is not None else 0.0)
        tr_act_unit = getattr(algo, "trailing_activate_unit", "usd") or "usd"
        tr_act_usd = round(hard_tp_usd * (tr_act_raw / 100.0), 4) if tr_act_unit == "percent" else tr_act_raw
        tr_off_raw = float(algo.trailing_sl_offset_usd if algo.trailing_sl_offset_usd is not None else 0.0)
        tr_off_unit = getattr(algo, "trailing_offset_unit", "usd") or "usd"
        peak_for_off = max(float(algo.trailing_peak_pnl_usd) if algo.trailing_peak_pnl_usd is not None else eval_upnl, eval_upnl)
        tr_off_usd = (
            round(max(0.0, peak_for_off) * (abs(tr_off_raw) / 100.0), 4)
            if tr_off_unit == "percent"
            else tr_off_raw
        )
        be_buf_val = getattr(algo, "breakeven_buffer_usd", None)
        decision = evaluate_trailing_stop_loss(
            trailing_enabled=algo.trailing_sl_enabled,
            activate_usd=tr_act_usd,
            offset_usd=tr_off_usd,
            hard_sl_usd=hard_sl_usd,
            hard_tp_usd=hard_tp_usd,
            peak_pnl_usd=algo.trailing_peak_pnl_usd,
            current_pnl_usd=eval_upnl,
            tp_pnl_usd=tp_pnl,
            breakeven_enabled=bool(getattr(algo, "breakeven_enabled", False)),
            breakeven_activate_usd=be_act_usd,
            breakeven_buffer_usd=float(be_buf_val) if be_buf_val is not None else 1.0,
            estimated_fees_usd=est_fees_usd,
            disable_tp_on_trailing=bool(getattr(algo, "disable_tp_on_trailing", False)),
            locked_floor_usd=prev_floor,
        )
        if open_cycle is not None and not manual_close and not paper_expired:
            was_held = open_cycle.id in _SPIKE_SINCE
            decision = spike_guard(active_mode, open_cycle.id, decision, positions, monotonic())
            if not was_held and open_cycle.id in _SPIKE_SINCE:
                await _add_log(db, algo, "spike_hold", decision["reason"], btc_spot_usd=spot, combined_pnl_usd=eval_upnl, cycle=open_cycle)
        algo.trailing_peak_pnl_usd = decision["peak_pnl_usd"]
        algo.trailing_floor_pnl_usd = decision["floor_pnl_usd"]
        if open_cycle is not None and not manual_close:
            samples = list((getattr(open_cycle, "exit_thresholds", None) or {}).get("samples", []))
            sample = {"time": now_utc.isoformat(), "pnl_usd": eval_upnl, "spot": spot,
                      "sl_usd": decision["floor_pnl_usd"] if decision["active_rule"] in ("breakeven", "trailing") else -hard_sl_usd,
                      "sl_rule": decision["active_rule"], "tp_usd": hard_tp_usd if decision["tp_enabled"] else None,
                      "combined_premium": sum(_num(p.get("exit_price") or p.get("mark_price")) for p in positions),
                      "fees_usd": est_fees_usd}
            if not samples or samples[-1]["time"][:16] != sample["time"][:16] or decision["action"] != "hold":
                samples.append(sample)
            open_cycle.exit_thresholds = {
                "samples": samples[-1440:],
                "stop_loss_usd": -hard_sl_usd,
                "take_profit_usd": hard_tp_usd,
                "tp_enabled": decision["tp_enabled"],
                "protected_stop_usd": (
                    decision["floor_pnl_usd"] if decision["active_rule"] in ("breakeven", "trailing") else None
                ),
            }

        exit_mins = _minutes_of_day(algo.exit_time_ist)
        entry_mins = _minutes_of_day(algo.entry_time_ist)
        if open_cycle is not None and open_cycle.entry_time_utc is not None:
            entry_dt = open_cycle.entry_time_utc
            entry_ist = (entry_dt if entry_dt.tzinfo else entry_dt.replace(tzinfo=UTC)).astimezone(IST)
            exit_date = entry_ist.date() + timedelta(days=1 if (exit_mins <= entry_mins) else 0)
            scheduled_exit_ist = datetime.combine(exit_date, time(exit_mins // 60, exit_mins % 60), IST)
            past_exit = now_ist >= scheduled_exit_ist
        else:
            past_exit = (
                (now_mins >= exit_mins and now_mins <= exit_mins + 5)
                if (exit_mins > entry_mins or algo.last_entered_date_ist != today_ist_str)
                else False
            )
            if exit_mins > entry_mins and now_mins >= exit_mins:
                past_exit = True

        action = decision["action"]
        if manual_close:
            action = "close_manual"
            decision["reason"] = "Manual close requested from algo execution history."
            if open_cycle.peak_pnl_usd is not None:
                decision["peak_pnl_usd"] = max(open_cycle.peak_pnl_usd, decision["peak_pnl_usd"])
        if action == "hold" and (past_exit or paper_expired):
            action = "close_time"
            if paper_expired:
                decision["reason"] = f"Option contract expired/settled for paper cycle at P&L ${total_upnl:.2f}"
            else:
                decision["reason"] = f"Scheduled exit window {algo.exit_time_ist} IST reached at P&L ${total_upnl:.2f}"

        if action != "hold" and (active_mode == "paper" or (active_mode == "live" and client is not None)):
            end_bal: float | None = None
            if active_mode == "live" and client is not None:
                if open_cycle is not None and not manual_close and _exit_paused(open_cycle):
                    return {"status": "exit_failed", "message": algo.last_message}
                closed = await close_all_active_positions(
                    client, positions, tag=f"dr{open_cycle.id}-x" if open_cycle is not None else None
                )
                if open_cycle is not None:
                    record_live_exit_orders(open_cycle, closed, now_utc)
                    _note_exit_result(open_cycle, rejected=len(closed) < len(positions))
                if open_cycle is not None:
                    open_cycle.close_reason = decision["reason"][:256]
                if len(closed) < len(positions):
                    # Never mark the cycle closed while legs are still open: it is what scopes this
                    # algo's ownership, so closing it would orphan the legs with no algo stop.
                    prev_status = algo.last_status
                    algo.last_status = "exit_failed"
                    algo.last_message = (
                        f"[LIVE] {decision['reason']} — exit orders failed for "
                        f"{len(positions) - len(closed)}/{len(positions)} legs; retrying. Check Delta and trading mode."
                    )[:500]
                    if prev_status != "exit_failed":
                        await _add_log(db, algo, "error", algo.last_message, btc_spot_usd=spot, combined_pnl_usd=total_upnl, cycle=open_cycle)
                        fire_action_email(
                            account,
                            event_type="ALGO ERROR",
                            title=f"{algo.name} · Exit failed",
                            subtitle=algo.last_message,
                            mode="LIVE",
                            pnl_usd=total_upnl,
                            fees_usd=est_fees_usd,
                            spot_usd=spot,
                            positions=positions,
                            details={"Algo": algo.name, "Open legs": ", ".join(str(p.get("symbol")) for p in positions)},
                        )
                    await db.flush()
                    return {"status": "exit_failed", "message": algo.last_message}
                algo.last_status = "exit_pending"
                algo.last_message = f"[LIVE] {decision['reason']} — close orders submitted; awaiting fills."
                if open_cycle is not None:
                    open_cycle.close_reason = decision["reason"][:256]
                await db.flush()
                return {"status": "exit_pending", "message": algo.last_message}
            else:
                closed = [
                    {
                        "symbol": p.get("symbol"),
                        "order": {
                            "id": f"PAPER-EXIT-{idx + 1}",
                            "side": "buy" if _num(p.get("size")) < 0 else "sell",
                            "size": abs(int(_num(p.get("size")))),
                            "price": round(_num(p.get("exit_price") or p.get("mark_price")), 2),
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
            net_pnl_val = round(total_upnl - est_fees_usd, 2)  # live pays the same fees as paper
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
                            "order_uid": str(uuid4()),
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
                open_cycle.exit_combined_premium_usd = round(sum(_num(p.get("exit_price") or p.get("mark_price")) for p in positions), 2)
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
                cycle=open_cycle,
            )
            await db.flush()
            exit_event_map = {
                "close_sl": "STOP LOSS HIT",
                "close_tp": "TAKE PROFIT HIT",
                "close_trailing_sl": (
                    "BREAKEVEN SL HIT"
                    if decision.get("active_rule") == "breakeven"
                    else "TRAILING SL HIT"
                ),
                "close_time": "SCHEDULED EXIT",
                "close_manual": "POSITION CLOSED",
            }
            if open_cycle is not None and open_cycle.entry_spot_usd:
                for p in positions:
                    if not p.get("entry_spot_usd"):
                        p["entry_spot_usd"] = float(open_cycle.entry_spot_usd)
            entry_ist_dt = None
            if open_cycle is not None and open_cycle.entry_time_utc is not None:
                e_utc = open_cycle.entry_time_utc
                entry_ist_dt = (e_utc if e_utc.tzinfo else e_utc.replace(tzinfo=UTC)).astimezone(IST)
            entry_time_label = entry_ist_dt.strftime("%d %b %Y, %I:%M %p IST") if entry_ist_dt else None
            exit_time_label = now_ist.strftime("%d %b %Y, %I:%M %p IST")
            dur_label = None
            if entry_ist_dt is not None:
                mins = max(1, int((now_ist - entry_ist_dt).total_seconds() // 60))
                dur_label = f"{mins // 60}h {mins % 60}m" if mins >= 60 else f"{mins}m"
            for p in positions:
                if entry_time_label and not p.get("entry_time_ist"):
                    p["entry_time_ist"] = entry_time_label
                p["exit_time_ist"] = exit_time_label
            combined_entry_px = round(sum(_num(p.get("entry_price")) for p in positions), 2)
            combined_mark_px = round(sum(_num(p.get("mark_price") or p.get("exit_price")) for p in positions), 2)
            exit_details = {
                "Algo": algo.name,
                "Entry Time (IST)": entry_time_label or "—",
                "Exit Time (IST)": exit_time_label,
                "Holding Duration": dur_label or "—",
                "Scheduled Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST{' (+1d)' if algo.exit_time_ist <= algo.entry_time_ist else ''}",
                "Closed Positions": f"{len(closed)}/{len(positions)}",
                "Symbols": ", ".join(str(c.get("symbol") or "") for c in closed) or "None",
                "Current P&L at Hit": f"{'+' if total_upnl >= 0 else '-'}${abs(total_upnl):.2f}",
                "Reason": decision["reason"],
            }
            if open_cycle is not None and open_cycle.entry_spot_usd and spot:
                es = float(open_cycle.entry_spot_usd)
                sp_pct = ((spot - es) / es) * 100.0 if es > 0 else 0.0
                exit_details["Spot Trajectory"] = f"${es:,.2f} → ${spot:,.2f} ({sp_pct:+.2f}%)"
            if decision["peak_pnl_usd"] is not None:
                pk = float(decision["peak_pnl_usd"])
                exit_details["Peak P&L"] = f"{'+' if pk >= 0 else '-'}${abs(pk):.2f}"
            if decision["floor_pnl_usd"] is not None:
                fl = float(decision["floor_pnl_usd"])
                exit_details["Locked Floor"] = f"{'+' if fl >= 0 else '-'}${abs(fl):.2f}"
            if action == "close_trailing_sl" and decision["peak_pnl_usd"] is not None:
                pk = float(decision["peak_pnl_usd"])
                fl = float(decision["floor_pnl_usd"] or 0.0)
                trail_floor_val = round(pk - abs(tr_off_usd), 2) if (algo.trailing_sl_enabled and pk >= tr_act_usd) else None
                be_floor_val = round(max(0.0, est_fees_usd) + max(0.0, float(getattr(algo, "breakeven_buffer_usd", 1.0) or 0.0)), 2)
                if trail_floor_val is not None and abs(fl - trail_floor_val) <= 0.02 and (not getattr(algo, "breakeven_enabled", False) or trail_floor_val >= be_floor_val):
                    act_desc = f"{tr_act_raw:g}% of TP (+${tr_act_usd:.2f})" if tr_act_unit == "percent" else f"+${tr_act_usd:.2f}"
                    off_desc = f"{tr_off_raw:g}% of Peak (-${tr_off_usd:.2f})" if tr_off_unit == "percent" else f"-${tr_off_usd:.2f}"
                    exit_details["Trailing SL Calculation"] = f"Peak +${pk:.2f} {off_desc} = +${fl:.2f} (Activated at {act_desc})"
                else:
                    buf_val = max(0.0, float(getattr(algo, "breakeven_buffer_usd", 1.0) or 0.0))
                    exit_details["Floor Calculation"] = f"Breakeven Floor (Fees ${est_fees_usd:.2f} + Buffer +${buf_val:.2f}) = +${fl:.2f}"
            if combined_entry_px > 0:
                exit_details["Price at Hit"] = f"Combined Entry ${combined_entry_px:,.2f} → Mark at Hit ${combined_mark_px:,.2f}"
            exit_floor_val = decision["floor_pnl_usd"]
            if exit_floor_val is None:
                if action == "close_sl":
                    exit_floor_val = -abs(hard_sl_usd)
                elif action == "close_tp":
                    exit_floor_val = abs(hard_tp_usd)
            fire_action_email(
                account,
                event_type=exit_event_map.get(action, "POSITION CLOSED"),
                title=f"{algo.name} · {_event_label(exit_event_map.get(action, 'POSITION CLOSED'))}",
                subtitle=algo.last_message,
                mode=active_mode.upper(),
                pnl_usd=total_upnl,
                fees_usd=est_fees_usd,
                peak_pnl_usd=decision["peak_pnl_usd"],
                floor_pnl_usd=exit_floor_val,
                spot_usd=spot,
                positions=positions,
                details=exit_details,
            )
            return {"status": action, "message": algo.last_message}

        newly_locked_be = (
            prev_floor is None
            and decision["floor_pnl_usd"] is not None
            and decision.get("active_rule") == "breakeven"
        )
        newly_activated_trail = (
            decision.get("active_rule") == "trailing"
            and decision["floor_pnl_usd"] is not None
            and (
                prev_floor is None
                or (
                    algo.trailing_sl_enabled
                    and (prev_peak is None or float(prev_peak) < tr_act_usd)
                    and (decision["peak_pnl_usd"] or 0.0) >= tr_act_usd
                )
            )
        )
        if newly_locked_be or newly_activated_trail:
            is_trail_lock = decision.get("active_rule") == "trailing"
            lock_entry_ist = None
            lock_dur = None
            if open_cycle is not None and open_cycle.entry_time_utc is not None:
                e_utc = open_cycle.entry_time_utc
                lock_dt = (e_utc if e_utc.tzinfo else e_utc.replace(tzinfo=UTC)).astimezone(IST)
                lock_entry_ist = lock_dt.strftime("%d %b %Y, %I:%M %p IST")
                l_mins = max(1, int((now_ist - lock_dt).total_seconds() // 60))
                lock_dur = f"{l_mins // 60}h {l_mins % 60}m" if l_mins >= 60 else f"{l_mins}m"
            fire_action_email(
                account,
                event_type="TRAILING SL ACTIVE" if is_trail_lock else "BREAKEVEN LOCKED",
                title=f"{algo.name} · Profit floor locked",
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
                    "Protection Rule": "Trailing SL" if is_trail_lock else "Breakeven Lock",
                    "Entry Time (IST)": lock_entry_ist or "—",
                    "Elapsed Duration": lock_dur or "—",
                    "Open Positions": len(positions),
                    "Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST{' (+1d)' if algo.exit_time_ist <= algo.entry_time_ist else ''}",
                },
            )

        if open_cycle is not None:
            mtm_net = round(total_upnl - est_fees_usd, 2)
            open_cycle.gross_pnl_usd = round(total_upnl, 2)
            open_cycle.fees_usd = round(est_fees_usd, 2)
            open_cycle.net_pnl_usd = mtm_net
            open_cycle.peak_pnl_usd = decision["peak_pnl_usd"]
            open_cycle.exit_combined_premium_usd = round(sum(_num(p.get("exit_price") or p.get("mark_price")) for p in positions), 2)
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

    # Live cycle with none of its legs on Delta (closed by hand or elsewhere, or settled): reaching here means
    # the positions fetch succeeded, so close the record instead of leaving it "open" forever.
    if _is_orphaned_live_cycle(open_cycle, active_mode, client, now_utc):
        try:
            fills = await client.all_recent_fills(
                max_pages=10, start_time_us=int((open_cycle.entry_time_utc - timedelta(seconds=5)).timestamp() * 1000000),
                max_age=RECONCILE_FILLS_MAX_AGE,
            )
            result = reconcile_fills(open_cycle, fills, allow_manual=False)
            if result is None:
                symbols = (open_cycle.call_symbol, open_cycle.put_symbol)
                overlapping = await db.scalar(
                    select(AlgoTradeCycle.id).where(
                        AlgoTradeCycle.owner_key == open_cycle.owner_key,
                        AlgoTradeCycle.id != open_cycle.id,
                        AlgoTradeCycle.mode == "live",
                        AlgoTradeCycle.entry_time_utc <= now_utc,
                        or_(AlgoTradeCycle.exit_time_utc.is_(None), AlgoTradeCycle.exit_time_utc >= open_cycle.entry_time_utc),
                        or_(AlgoTradeCycle.call_symbol.in_(symbols), AlgoTradeCycle.put_symbol.in_(symbols)),
                    ).limit(1)
                )
                if overlapping is None:
                    result = reconcile_fills(open_cycle, fills) or reconcile_fills(
                        open_cycle, fills, settlements=await _settlements(open_cycle, now_utc)
                    )
        except (httpx.HTTPError, HTTPException, ValueError, TypeError, KeyError):
            result = None
        if result is None:
            algo.last_status = "reconciliation_pending"
            algo.last_message = "Positions are flat. Waiting for complete exchange fills to confirm final P&L."
            await db.flush()
            return {"status": "reconciliation_pending", "message": algo.last_message}
        apply_reconciliation(open_cycle, result)
        open_cycle.status = "closed"
        try:
            balances = await client.wallet_balances()
            open_cycle.ending_capital_usd = round(sum(_to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD")) for b in balances), 2)
        except (httpx.HTTPError, HTTPException, ValueError, TypeError, KeyError):
            pass
        open_cycle.exit_spot_usd = round(spot, 2) if spot else None
        open_cycle.close_reason = open_cycle.close_reason or "Manual or external close; reconciled using actual fills."
        algo.total_pnl_usd = round(algo.total_pnl_usd + open_cycle.net_pnl_usd, 2)
        algo.last_status = "reconciled"
        algo.last_message = f"Cycle #{open_cycle.id} reconciled from actual exchange fills. Net P&L ${open_cycle.net_pnl_usd:.2f}."
        await _add_log(db, algo, "reconciled", algo.last_message, btc_spot_usd=spot, combined_pnl_usd=open_cycle.net_pnl_usd, cycle=open_cycle)
        await db.flush()
        rec_entry_ist = None
        if open_cycle.entry_time_utc is not None:
            e_u = open_cycle.entry_time_utc
            rec_entry_ist = (e_u if e_u.tzinfo else e_u.replace(tzinfo=UTC)).astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")
        fire_action_email(
            account,
            event_type="POSITION CLOSED",
            title=f"{algo.name} · Cycle reconciled",
            subtitle=algo.last_message,
            mode="LIVE",
            pnl_usd=open_cycle.gross_pnl_usd if open_cycle.gross_pnl_usd else open_cycle.net_pnl_usd,
            fees_usd=open_cycle.fees_usd,
            peak_pnl_usd=open_cycle.peak_pnl_usd,
            spot_usd=spot,
            details={
                "_pnl_basis": "Actual fills",
                "Algo": algo.name,
                "Call": open_cycle.call_symbol,
                "Put": open_cycle.put_symbol,
                "Entry Time (IST)": rec_entry_ist or "—",
                "Exit Time (IST)": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
            },
        )
        return {"status": "reconciled", "message": algo.last_message}

    if open_cycle is not None and active_mode == "live":
        return {"status": "reconciliation_pending", "message": "Waiting for exchange positions and fills."}

    if manual_close:
        raise HTTPException(409, "No current positions are available to close.")

    # 2. Entry check (paused / emergency-stopped algos still manage exits above, but never enter)
    if not algo.is_active:
        algo.last_status = "paused"
        algo.last_message = "Paused: no new entries."
        await db.flush()
        return {"status": "paused", "message": algo.last_message}
    try:
        active_days = loads(algo.active_days_json or "[0,1,2,3,4,5,6]")
    except ValueError:
        active_days = [0, 1, 2, 3, 4, 5, 6]

    now_mins = now_ist.hour * 60 + now_ist.minute
    entry_mins = _minutes_of_day(algo.entry_time_ist)
    prem_filter_on = bool(getattr(algo, "prem_diff_filter_enabled", False))
    scan_before = int(getattr(algo, "prem_diff_scan_before_minutes", 30) or 0) if prem_filter_on else 0
    in_scan_window, is_at_deadline = _prem_scan_state(now_mins, entry_mins, scan_before)
    in_entry_window = in_scan_window if prem_filter_on else (now_mins == entry_mins)

    if not force_check and (now_ist.weekday() not in active_days or not in_entry_window):
        algo.last_status = "waiting_window"
        algo.last_message = f"Waiting for {algo.entry_time_ist} IST entry window ({asset} ${spot:,.2f})" if spot else "Waiting for entry window"
        await db.flush()
        return {"status": "waiting_window", "message": algo.last_message}

    if not force_check and algo.last_entered_date_ist == today_ist_str:
        algo.last_status = "entered_today"
        algo.last_message = f"Already entered on {today_ist_str} IST."
        await db.flush()
        return {"status": "entered_today", "message": algo.last_message}

    # Throttle pre-entry balance scanning to a 5-second interval (never delay the final deadline check).
    if (
        not force_check
        and prem_filter_on
        and not is_at_deadline
        and prev_last_run_at is not None
        and (now_utc - prev_last_run_at).total_seconds() < 4.5
    ):
        algo.last_run_at = prev_last_run_at
        return {"status": algo.last_status or "waiting_prem_balance", "message": algo.last_message or "Scanning"}

    # Sideways filter
    move_pct = await _recent_spot_move_pct(db, algo.owner_key, spot, asset=asset)
    if algo.sideways_filter_enabled and move_pct > algo.max_spot_move_pct:
        algo.last_status = "skipped_not_sideways"
        algo.last_message = f"Skipped: {asset} moved {move_pct:.2f}% > sideways limit {algo.max_spot_move_pct:.2f}%."
        await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
        await db.flush()
        return {"status": "skipped_not_sideways", "message": algo.last_message}

    if spot is None:
        algo.last_status = "error"
        algo.last_message = f"{asset} spot unavailable for ATM straddle selection."
        await db.flush()
        return {"status": "error", "message": algo.last_message}

    call_mode = getattr(algo, "call_moneyness", "atm") or "atm"
    put_mode = getattr(algo, "put_moneyness", "atm") or "atm"
    picked = _pick_atm_straddle(tickers, spot, getattr(algo, "expiry_mode", "daily") or "daily", now_utc, asset=asset, call_moneyness=call_mode, put_moneyness=put_mode)
    if picked is None:
        from app.services.option_moneyness import format_moneyness

        algo.last_status = "error"
        algo.last_message = f"No matching {asset} {format_moneyness(call_mode)} CE & {format_moneyness(put_mode)} PE pair found on Delta Exchange."
        await db.flush()
        return {"status": "error", "message": algo.last_message}

    call_t, put_t, combined_prem = picked
    combined_prem_filter_on = bool(getattr(algo, "combined_prem_filter_enabled", False))
    if combined_prem_filter_on:
        min_prem = float(getattr(algo, "min_combined_premium_usd", 0.0) or 0.0)
        max_prem = getattr(algo, "max_combined_premium_usd", None)
        if min_prem > 0 and combined_prem < min_prem:
            prev_status = algo.last_status
            algo.last_status = "skipped_low_premium"
            algo.last_message = f"Skipped: combined premium ${combined_prem:.2f} < min ${min_prem:.2f}."
            if prev_status != "skipped_low_premium":
                await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "skipped_low_premium", "message": algo.last_message}
        if max_prem is not None and float(max_prem) > 0 and combined_prem >= float(max_prem):
            prev_status = algo.last_status
            algo.last_status = "skipped_high_premium"
            algo.last_message = f"Skipped: combined premium ${combined_prem:.2f} ≥ max ${float(max_prem):.2f}."
            if prev_status != "skipped_high_premium":
                await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "skipped_high_premium", "message": algo.last_message}

    if prem_filter_on:
        src = getattr(algo, "prem_diff_price_source", "mark") or "mark"
        max_pct = float(getattr(algo, "max_prem_diff_pct", 10.0) or 10.0)
        enter_on_timeout = bool(getattr(algo, "prem_diff_enter_on_timeout", False))
        c_prem = _ticker_prem_for_balance(call_t, src)
        p_prem = _ticker_prem_for_balance(put_t, src)
        diff = prem_diff_pct(c_prem, p_prem)
        algo.last_run_at = now_utc
        if diff is None or diff > max_pct:
            diff_str = f"{diff:.2f}%" if diff is not None else "n/a"
            if not is_at_deadline and not force_check:
                prev_status = algo.last_status
                algo.last_status = "waiting_prem_balance"
                algo.last_message = f"Scanning ATM balance ({src}): Call ${c_prem:.2f} vs Put ${p_prem:.2f} ({diff_str} > {max_pct:.2f}%)."
                if prev_status != "waiting_prem_balance":
                    await _add_log(db, algo, "scan", algo.last_message, btc_spot_usd=spot)
                await db.flush()
                return {"status": "waiting_prem_balance", "message": algo.last_message}
            if not enter_on_timeout:
                algo.last_entered_date_ist = today_ist_str
                algo.last_status = "skipped_prem_imbalance"
                algo.last_message = f"Skipped at {algo.entry_time_ist} IST: Call ${c_prem:.2f} vs Put ${p_prem:.2f} ({diff_str} > {max_pct:.2f}%)."
                await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
                _email_prem_imbalance(account, algo, call_t, put_t, c_prem, p_prem, diff)
                await db.flush()
                return {"status": "skipped_prem_imbalance", "message": algo.last_message}
            await _add_log(db, algo, "scan", f"Scan window ended ({diff_str} > {max_pct:.2f}%); entering anyway per timeout setting.", btc_spot_usd=spot)

    start_capital: float | None = None
    entry_orders: list[dict[str, Any]] = []
    auto_sizing_res: AutoLotSizingResult | None = None
    depth_clamped = False
    if algo.execution_mode == "live":
        if client is None:
            algo.last_status = "error"
            algo.last_message = "Live mode requires an active Delta Exchange API key."
            await _add_log(db, algo, "error", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "error", "message": algo.last_message}
        # Manual "evaluate now" (force_check) enters immediately outside the window: the user confirmed it, LIVE trading
        # must be on, the per-algo lock stops double clicks, and an open cycle above means it manages instead of re-entering.
        trading_mode = await permission_for(account)()
        if trading_mode != LIVE:
            # Not marked entered: if the owner enables live trading inside the window, entry can still happen.
            prev_status = algo.last_status
            algo.last_status = "blocked_trading_disabled"
            algo.last_message = f"Entry blocked: trading mode is {trading_mode.upper()} (enable LIVE TRADING to allow entries)."
            if prev_status != "blocked_trading_disabled":
                await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "blocked_trading_disabled", "message": algo.last_message}
        sizing_mode = _algo_sizing_mode(algo)
        # Enough balance for this straddle? Otherwise skip today without touching the account.
        try:
            levs, balances = await asyncio.gather(
                _entry_leverage(algo, call_t, put_t),
                client.wallet_balances(),
            )
            avail = await available_margin_usd(client, balances=balances)
            if sizing_mode == "auto_pct":
                auto_sizing_res = _auto_size_for_algo(
                    algo, call_t, put_t, spot, capital_usd=avail, levs=levs, is_paper=False
                )
                need = auto_sizing_res.est_total_req_usd
                short = auto_sizing_res.ce_lots < 1 or auto_sizing_res.pe_lots < 1
                why = auto_sizing_res.warnings[0] if auto_sizing_res.warnings else f"usable margin too low (${avail:,.2f} available)"
            else:
                need = await estimate_entry_margin(algo, call_t, put_t, spot, leverage=levs, account=account)
                short = avail < need
                why = f"about ${need:,.2f} margin needed, ${avail:,.2f} available"
        except (httpx.HTTPError, HTTPException, ValueError, TypeError) as exc:
            need = avail = 0.0
            short, why = True, f"balance could not be read ({getattr(exc, 'detail', None) or type(exc).__name__})"
        if short:
            algo.last_entered_date_ist = today_ist_str
            algo.last_status = "skipped_insufficient_margin"
            algo.last_message = f"Entry skipped: {why}. No order placed."[:500]
            await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            if need and (algo.id, today_ist_str) not in _MARGIN_SHORT_EMAILED:
                _MARGIN_SHORT_EMAILED.add((algo.id, today_ist_str))
                _email_low_margin(account, algo, need, avail, skipped=True)
            return {"status": "skipped_insufficient_margin", "message": algo.last_message}
        start_capital = round(sum(_to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD")) for b in balances), 2)
        if any(p.get("symbol") in (call_t["symbol"], put_t["symbol"]) for p in live_positions):
            algo.last_status = "waiting_window"
            algo.last_message = "A selected option leg already has live account exposure. Entry skipped to preserve independent cycle accounting."
            await db.flush()
            return {"status": "waiting_window", "message": algo.last_message}
        if auto_sizing_res is not None:
            call_lots, put_lots = auto_sizing_res.ce_lots, auto_sizing_res.pe_lots
        else:
            call_lots, put_lots = _resolve_algo_leg_lots(algo, call_t, put_t)
        leg_lots = (call_lots, put_lots)
        # Both legs need visible liquidity, regardless of their distance from mark.
        try:
            books = await asyncio.gather(public_l2_orderbook(call_t["symbol"]), public_l2_orderbook(put_t["symbol"]))
        except (httpx.HTTPError, HTTPException, ValueError, TypeError):
            books = (None, None)
        depth = [_bid_depth(book) for book in books]
        not_sent = None
        if None in books:
            not_sent = "order book unavailable"
        elif depth[0] < call_lots or depth[1] < put_lots:
            if getattr(algo, "clamp_to_bid_depth", False):
                c_clamped, p_clamped = clamp_lots_to_depth(call_lots, put_lots, depth[0], depth[1])
                if c_clamped >= 1 and p_clamped >= 1:
                    call_lots, put_lots = c_clamped, p_clamped
                    leg_lots = (call_lots, put_lots)
                    depth_clamped = True
                else:
                    not_sent = f"insufficient market bid depth (CALL {depth[0]:g}/{call_lots}, PUT {depth[1]:g}/{put_lots})"
            else:
                not_sent = f"insufficient market bid depth (CALL {depth[0]:g}/{call_lots}, PUT {depth[1]:g}/{put_lots})"
        if not_sent:
            # Nothing sent yet, so nothing to unwind; the next tick in the window retries (logged once).
            prev_status = algo.last_status
            algo.last_status = "entry_not_sent"
            algo.last_message = f"Entry not sent: {not_sent}. No order placed."[:500]
            if prev_status != "entry_not_sent":
                await _add_log(db, algo, "error", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "error", "message": algo.last_message}
        await asyncio.gather(
            client.set_leverage(int(call_t["product_id"]), levs[0]),
            client.set_leverage(int(put_t["product_id"]), levs[1]),
        )
        if not force_check and not _is_entry_moment_valid(algo, datetime.now(IST), today_ist_str):
            algo.last_status = "waiting_window"
            algo.last_message = "Scheduled entry window elapsed during preparation; no market order placed."
            await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "waiting_window", "message": algo.last_message}
        # Commit the intent before submitting either order, so recovery can manage any exchange fills.
        intent_id = await _commit_entry_intent(
            algo, call_t, put_t, combined_prem, spot, now_utc, start_capital, levs,
            call_lots=call_lots, put_lots=put_lots,
        )
        if not force_check and not _is_entry_moment_valid(algo, datetime.now(IST), today_ist_str):
            intent = await db.get(AlgoTradeCycle, intent_id)
            intent.status = "entry_failed"
            intent.exit_time_utc = datetime.now(UTC)
            intent.close_reason = "Scheduled minute elapsed before order submission; no order placed."
            algo.last_status = "waiting_window"
            algo.last_message = intent.close_reason
            await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            return {"status": "waiting_window", "message": algo.last_message}
        call_oid = client_order_id(f"dr{intent_id}-e", call_t["product_id"])
        put_oid = client_order_id(f"dr{intent_id}-e", put_t["product_id"])
        orders = [(call_t, call_oid), (put_t, put_oid)]

        async def send_leg(i: int) -> Any:
            ticker, oid = orders[i]
            qty = leg_lots[i]
            try:
                res = await client.place_order(
                    {
                        "product_id": int(ticker["product_id"]),
                        "side": "sell",
                        "size": qty,
                        "order_type": "market_order",
                        "time_in_force": "ioc",
                        "client_order_id": oid,
                    }
                )
            except Exception as exc:  # noqa: BLE001 - any failure is resolved by order lookup / unwind below
                res = exc
            return await _resolve_entry_fill(client, res, oid, qty)

        # Sequential, thinner book first: the second leg is only sent once the first is fully filled,
        # so a failure on the first leg never leaves a single naked short open.
        first = 0 if (depth[0] - call_lots) <= (depth[1] - put_lots) else 1
        results: list[Any] = [None, None]
        results[first] = await send_leg(first)
        if _filled_lots(results[first], leg_lots[first]) == leg_lots[first]:
            results[1 - first] = await send_leg(1 - first)
        else:
            other_qty = leg_lots[1 - first]
            results[1 - first] = {"size": other_qty, "unfilled_size": other_qty, "not_sent": True}
        call_res, put_res = results
        fills = (_filled_lots(call_res, call_lots), _filled_lots(put_res, put_lots))
        if fills != leg_lots:
            legs, submitted, checked_positions = await _unwind_failed_entry(
                client, call_t, put_t, leg_lots, call_res, put_res, ticker_by_symbol, live_positions, tag=f"dr{intent_id}-u"
            )
            targets = {leg["symbol"]: int(leg["abs_size"]) for leg in legs}
            confirmed = [
                item for item in submitted
                if item["symbol"] in targets and _filled_lots(item["order"], targets[item["symbol"]]) == targets[item["symbol"]]
            ]
            reconciled = (None not in fills or checked_positions) and len(confirmed) == len(legs)
            intent = await db.get(AlgoTradeCycle, intent_id)
            if intent is not None and reconciled:
                intent.status = "entry_failed"
                intent.exit_time_utc = now_utc
                intent.close_reason = (
                    "Entry failed; unwind fills confirmed." if confirmed else "Entry failed; no entry fills found."
                )
            # An uncertain unwind leaves the cycle open for the existing position checks.
            algo.last_entered_date_ist = today_ist_str
            algo.last_status = "error"
            algo.last_message = (
                f"Straddle entry failed (CALL: {_leg_outcome(call_res, call_lots)}; PUT: {_leg_outcome(put_res, put_lots)}; "
                f"market IOC). "
                f"Unwind fills confirmed: {len(confirmed)}/{len(legs)} leg(s). "
                f"Close requests accepted: {len(submitted)}. Verify positions and fills on Delta."
            )[:500]
            await _add_log(db, algo, "error", algo.last_message, btc_spot_usd=spot)
            await db.flush()
            if not reconciled:
                email_summary = "Straddle not opened, but fills or closes could not be confirmed. Check positions on Delta now."
            elif not legs:
                email_summary = "Straddle not opened. Nothing filled, so no position is open."
            else:
                email_summary = (
                    f"Straddle not opened. The filled leg{'s were' if len(legs) > 1 else ' was'} closed straight away; "
                    "no position is open."
                )
            fire_action_email(
                account,
                event_type="ALGO ERROR",
                title=f"{algo.name} · Entry cancelled",
                subtitle=email_summary,
                mode="LIVE",
                spot_usd=spot,
                details={
                    "_kind": "entry_cancelled",
                    "_exposure_unconfirmed": not reconciled,
                    "Algo": algo.name,
                    "Call leg": f"{call_t['symbol']}: {_leg_outcome(call_res, call_lots)}",
                    "Put leg": f"{put_t['symbol']}: {_leg_outcome(put_res, put_lots)}",
                    "Entry order type": "Market IOC",
                    "Closing fills confirmed": f"{len(confirmed)} of {len(legs)}",
                },
            )
            return {"status": "error", "message": algo.last_message}
        call_px, put_px = _sell_fill_price(call_t, call_res), _sell_fill_price(put_t, put_res)
        entry_orders = [
            {"action": "ENTRY", "order_uid": str(uuid4()), "leg": "CALL", "symbol": call_t["symbol"], "side": "sell", "size": call_lots, "price": call_px, "mark_price": _num(call_t.get("mark_price")), "order_id": (call_res or {}).get("id"), "client_order_id": (call_res or {}).get("client_order_id"), "time_utc": now_utc.isoformat()},
            {"action": "ENTRY", "order_uid": str(uuid4()), "leg": "PUT", "symbol": put_t["symbol"], "side": "sell", "size": put_lots, "price": put_px, "mark_price": _num(put_t.get("mark_price")), "order_id": (put_res or {}).get("id"), "client_order_id": (put_res or {}).get("client_order_id"), "time_utc": now_utc.isoformat()},
        ]
    else:
        levs = await _entry_leverage(algo, call_t, put_t)
        if _algo_sizing_mode(algo) == "auto_pct":
            vcap = float(getattr(algo, "virtual_capital_usd", None) or 1000.0)
            auto_sizing_res = _auto_size_for_algo(
                algo, call_t, put_t, spot, capital_usd=vcap, levs=levs, is_paper=True
            )
            if auto_sizing_res.ce_lots < 1 or auto_sizing_res.pe_lots < 1:
                algo.last_entered_date_ist = today_ist_str
                algo.last_status = "skipped_insufficient_margin"
                why = auto_sizing_res.warnings[0] if auto_sizing_res.warnings else f"virtual capital ${vcap:,.2f} too low"
                algo.last_message = f"Entry skipped: {why}."[:500]
                await _add_log(db, algo, "skipped", algo.last_message, btc_spot_usd=spot)
                await db.flush()
                return {"status": "skipped_insufficient_margin", "message": algo.last_message}
            call_lots, put_lots = auto_sizing_res.ce_lots, auto_sizing_res.pe_lots
            start_capital = round(auto_sizing_res.effective_capital_usd, 2)
        else:
            call_lots, put_lots = _resolve_algo_leg_lots(algo, call_t, put_t)
            default_cap = _num(getattr(account, "default_capital_usd", "100") if account is not None else "100", 100.0)
            start_capital = round(default_cap if default_cap > 0 else 100.0, 2)
        if not force_check and not _is_entry_moment_valid(algo, datetime.now(IST), today_ist_str):
            algo.last_status = "waiting_window"
            algo.last_message = "Scheduled entry window elapsed during preparation; no paper trade opened."
            await db.flush()
            return {"status": "waiting_window", "message": algo.last_message}
        call_px, put_px = _sell_fill_price(call_t), _sell_fill_price(put_t)
        entry_orders = [
            {"action": "ENTRY", "order_uid": str(uuid4()), "leg": "CALL", "symbol": call_t["symbol"], "side": "sell", "size": call_lots, "price": call_px, "mark_price": _num(call_t.get("mark_price")), "order_id": "PAPER-CE", "time_utc": now_utc.isoformat()},
            {"action": "ENTRY", "order_uid": str(uuid4()), "leg": "PUT", "symbol": put_t["symbol"], "side": "sell", "size": put_lots, "price": put_px, "mark_price": _num(put_t.get("mark_price")), "order_id": "PAPER-PE", "time_utc": now_utc.isoformat()},
        ]

    # The cycle records the credit actually received; combined_prem (mark) only gated the entry decision.
    filled_prem = round(call_px + put_px, 2)
    if algo.execution_mode == "live":
        entered_cycle = await db.get(AlgoTradeCycle, intent_id)
        if entered_cycle is not None:
            entered_cycle.orders_json = dumps(entry_orders, default=str)
            entered_cycle.entry_combined_premium_usd = filled_prem
    else:
        entered_cycle = _new_cycle(
            algo, call_t, put_t, filled_prem, spot, now_utc, start_capital,
            orders=entry_orders, leverage=levs, call_lots=call_lots, put_lots=put_lots,
        )
        db.add(entered_cycle)

    balancing_on = bool(getattr(algo, "normalize_lots_enabled", False))
    lots_desc = (
        f"{call_lots} CE / {put_lots} PE (auto {auto_sizing_res.capital_pct:g}%{' · balanced' if balancing_on else ''})"
        if auto_sizing_res is not None
        else (
            f"{call_lots} CE / {put_lots} PE (balanced)"
            if balancing_on
            else f"{call_lots} lots/leg (fixed)"
        )
    )
    algo.last_entered_date_ist = today_ist_str
    algo.total_runs += 1
    algo.last_status = "entered"
    algo.last_message = (
        f"[{algo.execution_mode.upper()}] Sold {asset} ATM straddle {call_t['symbol']} + {put_t['symbol']} "
        f"({lots_desc}, filled ${filled_prem:.2f} vs mark ${combined_prem:.2f}, {asset} move {move_pct:.2f}%)"
    )
    log_details = algo.last_message
    if auto_sizing_res is not None:
        log_details += f" | {_format_auto_sizing_log(auto_sizing_res, depth_clamped=depth_clamped)}"
    await _add_log(db, algo, "entered", log_details, btc_spot_usd=spot, combined_pnl_usd=0.0, cycle=entered_cycle)

    entry_ist_str = now_ist.strftime("%d-%b-%Y %H:%M IST")
    raw_entry_positions = [
        {
            "product_id": t.get("product_id"),
            "product_symbol": t["symbol"],
            "size": -abs(int(leg_qty)),
            "entry_price": px,
            "mark_price": _num(t.get("mark_price")),
            "contract_value": _num(t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE),
        }
        for t, px, leg_qty in ((call_t, call_px, call_lots), (put_t, put_px, put_lots))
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
    if entered_cycle is not None:
        entered_cycle.exit_thresholds = {
            "stop_loss_usd": -hard_sl_usd,
            "take_profit_usd": hard_tp_usd,
            "tp_enabled": hard_tp_usd > 0,
            "protected_stop_usd": None,
        }
    await db.flush()
    combined_credit_usd = round(
        sum(_num(ep.get("entry_price")) * abs(_num(ep.get("size"))) * _num(ep.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE) for ep in entry_positions),
        2,
    )

    fire_action_email(
        account,
        event_type="STRADDLE EXECUTED",
        title=f"{algo.name} · {asset} ATM straddle entered",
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
            "Lot Balancing": "Enabled (Equal premium · Mark)" if balancing_on else "Disabled (Fixed equal lots)",
            "Lots (CE / PE)": lots_desc,
            "Leverage": _leverage_label(levs),
            "Fill vs mark": f"{filled_prem:.2f} pts filled vs {combined_prem:.2f} pts mark (${combined_credit_usd:,.2f} credit)",
            "Hard SL / TP": f"-${abs(hard_sl_usd):,.2f} / +${abs(hard_tp_usd):,.2f}",
            "Starting Capital": f"${start_capital:,.2f}" if start_capital is not None else "—",
            "Entry Time (IST)": now_ist.strftime("%d %b %Y, %I:%M %p IST"),
            "Window": f"{algo.entry_time_ist} → {algo.exit_time_ist} IST{' (+1d)' if algo.exit_time_ist <= algo.entry_time_ist else ''}",
        },
    )
    return {"status": "entered", "message": algo.last_message}


# Separate lanes so paper work can never hold up a live stop. Together they stay below the worker's six DB
# connections, leaving one for the permission check every exit order makes.
LIVE_CONCURRENCY = 3
PAPER_CONCURRENCY = 2
ALGO_TIMEOUT_SECONDS = 20.0
TICK_WAIT_SECONDS = 0.25
_RUNNING: dict[tuple[str, int], asyncio.Task] = {}
_LANES: tuple[Any, asyncio.Semaphore, asyncio.Semaphore] | None = None


def _lanes() -> tuple[asyncio.Semaphore, asyncio.Semaphore]:
    """(live, paper) limits for the running event loop."""
    global _LANES
    loop = asyncio.get_running_loop()
    if _LANES is None or _LANES[0] is not loop:
        _LANES = (loop, asyncio.Semaphore(LIVE_CONCURRENCY), asyncio.Semaphore(PAPER_CONCURRENCY))
        _RUNNING.clear()
    return _LANES[1], _LANES[2]


_ENTRY_MARGIN_CHECKED: set[tuple[int, str]] = set()  # (algo_id, IST date) already pre-checked
_MARGIN_SHORT_EMAILED: set[tuple[int, str]] = set()  # (algo_id, IST date) already emailed about low balance


async def estimate_entry_margin(algo, call_t: dict, put_t: dict, spot: float, *, leverage: tuple[int, int] | None = None, account=None) -> float:
    """Approx. USD needed to open the straddle: Delta's order margin (lots x contract value x spot / leverage,
    per leg; matches Delta's order screen) plus entry fees."""
    levs = leverage if leverage is not None else await _entry_leverage(algo, call_t, put_t)
    c_lots, p_lots = _resolve_algo_leg_lots(algo, call_t, put_t)
    need = 0.0
    for t, lev, leg_qty in zip((call_t, put_t), levs, (c_lots, p_lots), strict=True):
        qty = leg_qty * _num(t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)
        need += qty * spot / max(lev, 1)
        need += option_fee_per_btc(spot, _num(t.get("mark_price"))) * qty
    return round(need, 2)


async def available_margin_usd(client, *, balances: list[dict] | None = None) -> float:
    if balances is None:
        balances = await client.wallet_balances()
    return round(
        sum(_to_usd(_num(b.get("available_balance")), str(b.get("asset_symbol") or "USD")) for b in balances),
        2,
    )


async def _check_entry_margin(algo, client, spot: float, tickers: list[dict], now_utc, account=None) -> tuple[float, float] | None:
    """(needed, available) for the straddle this algo would enter now; None when it cannot be worked out."""
    picked = _pick_atm_straddle(tickers, spot, getattr(algo, "expiry_mode", "daily") or "daily", now_utc,
                                asset=(algo.symbol or "BTC").upper(), call_moneyness=getattr(algo, "call_moneyness", "atm") or "atm", put_moneyness=getattr(algo, "put_moneyness", "atm") or "atm")
    if picked is None:
        return None
    subscribe_market_symbols((picked[0]["symbol"], picked[1]["symbol"]))
    # Warm the market stream and leverage cache ahead of the scheduled entry.
    if _algo_sizing_mode(algo) == "auto_pct":
        levs, avail = await asyncio.gather(
            _entry_leverage(algo, picked[0], picked[1]),
            available_margin_usd(client),
        )
        res = _auto_size_for_algo(algo, picked[0], picked[1], spot, capital_usd=avail, levs=levs, is_paper=False)
        if res.ce_lots < 1 or res.pe_lots < 1:
            # Report the cost of the smallest possible 1 CE + 1 PE pair + fees + buffer.
            cv_c = _num(picked[0].get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)
            cv_p = _num(picked[1].get("contract_value"), cv_c)
            min_raw = (
                cv_c * (spot / max(levs[0], 1) + 2.0 * option_fee_per_btc(spot, _num(picked[0].get("mark_price"))))
                + cv_p * (spot / max(levs[1], 1) + 2.0 * option_fee_per_btc(spot, _num(picked[1].get("mark_price"))))
            )
            buf = max(0.0, min(50.0, float(getattr(algo, "margin_buffer_pct", 5.0) or 5.0))) / 100.0
            need = round(min_raw / max(1.0 - buf, 0.5), 2)
            return need, avail
        return res.est_total_req_usd, avail
    need, available = await asyncio.gather(
        estimate_entry_margin(algo, picked[0], picked[1], spot, account=account),
        available_margin_usd(client),
    )
    return need, available


def _email_low_margin(account, algo, need: float, avail: float, *, skipped: bool) -> None:
    fire_action_email(
        account,
        event_type="ALGO ERROR",
        title=f"{algo.name} · {'Entry skipped' if skipped else 'Not enough margin'}",
        subtitle=(
            f"Entry skipped today: about ${need:,.2f} margin needed, ${avail:,.2f} available. No order was placed."
            if skipped
            else f"About ${need:,.2f} margin needed at {algo.entry_time_ist} IST, ${avail:,.2f} available. "
            "Add funds or reduce lots, or the entry will be skipped."
        ),
        mode="LIVE",
        details={
            "Algo": algo.name,
            "Lot Balancing": "Enabled (Equal premium · Mark)" if getattr(algo, "normalize_lots_enabled", False) else "Disabled (Fixed equal lots)",
            "Lots Per Leg": algo.lots_per_leg,
            "Margin needed (approx.)": f"${need:,.2f} (order margin + entry fees)",
            "Available balance": f"${avail:,.2f}",
            "Shortfall": f"${need - avail:,.2f}",
        },
    )


async def _precheck_entry_margin(algo_id: int, today_ist_str: str) -> None:
    """1-2 min before a live entry: check the balance covers the approx. margin (else email and touch nothing)."""
    from app.db.database import sessions

    _ENTRY_MARGIN_CHECKED.add((algo_id, today_ist_str))
    async with sessions.begin() as db:
        algo = await db.get(AlgoStrategy, algo_id)
        if algo is None or getattr(algo, "strategy_type", None) == "delta_neutral" or algo.execution_mode != "live" or not algo.is_active:
            return
        account = await db.get(User, algo.user_id) if algo.user_id is not None else None
        creds = resolve_user_delta_credentials(account) if account is not None or algo.owner_key == "operator" else None
        if creds is None:
            return
        client = DeltaClient(*creds, permission=permission_for(account))
        asset = (algo.symbol or "BTC").upper()
        try:
            tickers = await (public_btc_option_tickers() if asset == "BTC" else public_option_tickers(asset))
            spot = next((_num(t.get("spot_price")) for t in tickers if t.get("spot_price")), None)
            spot = spot or await (public_xaut_spot() if asset == "XAUT" else public_btc_spot())
            check = await _check_entry_margin(algo, client, spot, tickers, datetime.now(UTC), account)
        except (httpx.HTTPError, HTTPException, ValueError, TypeError) as exc:
            check = None
            await _add_log(db, algo, "info", f"Pre-entry check: margin estimate unavailable ({type(exc).__name__}); checked again at entry.")
        if check is not None:
            need, avail = check
            if avail < need:
                # Not enough balance: touch nothing on the account, just tell the user.
                await _add_log(db, algo, "error", f"Pre-entry check: about ${need:,.2f} margin needed, ${avail:,.2f} available. Entry will be skipped unless the balance rises.")
                _MARGIN_SHORT_EMAILED.add((algo.id, today_ist_str))
                _email_low_margin(account, algo, need, avail, skipped=False)
                return
            await _add_log(db, algo, "info", f"Pre-entry check: about ${need:,.2f} margin needed, ${avail:,.2f} available.")


async def _run_one_algo(algo_id: int) -> bool:
    from app.db.database import LOCK_ALGO, sessions, try_xact_lock

    async with sessions.begin() as db:
        # Guards double entry when a slow tick overlaps the next one (entered-today is only visible on commit).
        if not await try_xact_lock(db, LOCK_ALGO, algo_id):
            return False
        algo = await db.get(AlgoStrategy, algo_id)
        if algo is None:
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


_IDLE_SCAN_UNTIL: float = 0.0
_IDLE_SCAN_INTERVAL_SEC = 10.0


async def run_active_algos_tick(*, wait_all: bool = True) -> int:
    """Evaluate every due algo, live trades first; sleeps 10s when all active algos are idle.

    The persistent loop passes wait_all=False: one slow algo keeps running in the background and is skipped until it
    finishes, instead of delaying everyone else's stop-loss check.
    """
    global _IDLE_SCAN_UNTIL
    from app.db.database import sessions

    mono_now = monotonic()
    if mono_now < _IDLE_SCAN_UNTIL:
        return 0

    now_utc = datetime.now(UTC)
    now_ist = now_utc.astimezone(IST)
    today_ist_str = now_ist.date().isoformat()
    now_mins = now_ist.hour * 60 + now_ist.minute
    weekday = now_ist.weekday()

    async with sessions() as db:
        sched_rows = (
            await db.execute(
                select(
                    AlgoStrategy.id,
                    AlgoStrategy.entry_time_ist,
                    AlgoStrategy.active_days_json,
                    AlgoStrategy.last_entered_date_ist,
                    AlgoStrategy.last_status,
                    AlgoStrategy.last_run_at,
                    AlgoStrategy.execution_mode,
                    AlgoStrategy.prem_diff_filter_enabled,
                    AlgoStrategy.prem_diff_scan_before_minutes,
                ).where(AlgoStrategy.is_active.is_(True))
            )
        ).all()
        open_modes = (
            await db.execute(
                select(AlgoTradeCycle.algo_id, AlgoTradeCycle.mode).where(AlgoTradeCycle.status.in_(("open", "paper")))
            )
        ).all()
        with_open_cycle = {row.algo_id for row in open_modes}
        live_ids = {row.algo_id for row in open_modes if row.mode == "live"}

    due_ids: set[int] = set(with_open_cycle)
    heartbeat_ids: list[int] = []
    presync_ids: list[int] = []
    near_entry = bool(with_open_cycle)

    for row in sched_rows:
        aid = row.id
        if aid in due_ids:
            continue
        try:
            active_days = set(loads(row.active_days_json or "[0,1,2,3,4,5,6]"))
        except ValueError:
            active_days = set(range(7))
        entry_mins = _minutes_of_day(row.entry_time_ist)
        delta_mins = now_mins - entry_mins
        scan_before = int(row.prem_diff_scan_before_minutes or 0) if row.prem_diff_filter_enabled else 0
        in_scan, _ = _prem_scan_state(now_mins, entry_mins, scan_before)
        in_window = (
            weekday in active_days
            and row.last_entered_date_ist != today_ist_str
            and (in_scan if row.prem_diff_filter_enabled else delta_mins == 0)
        )
        if weekday in active_days and row.last_entered_date_ist != today_ist_str and (in_scan or -2 <= delta_mins <= 0):
            near_entry = True
            if row.execution_mode == "live" and -2 <= delta_mins <= -1 and (aid, today_ist_str) not in _ENTRY_MARGIN_CHECKED:
                presync_ids.append(aid)
        if in_window or row.last_status != "waiting_window":
            due_ids.add(aid)
            if row.execution_mode == "live":
                live_ids.add(aid)
            continue
        last_run = row.last_run_at
        if last_run is not None and last_run.tzinfo is None:
            last_run = last_run.replace(tzinfo=UTC)
        if last_run is None or (now_utc - last_run).total_seconds() >= 120:
            heartbeat_ids.append(aid)

    if heartbeat_ids:
        async with sessions.begin() as hb_db:
            await hb_db.execute(
                update(AlgoStrategy)
                .where(AlgoStrategy.id.in_(heartbeat_ids))
                .values(last_run_at=now_utc)
            )

    _IDLE_SCAN_UNTIL = 0.0 if (due_ids or near_entry) else (mono_now + _IDLE_SCAN_INTERVAL_SEC)
    if not due_ids and not presync_ids:
        return 0

    live_lane, paper_lane = _lanes()

    async def guarded(algo_id: int) -> bool:
        async with live_lane if algo_id in live_ids else paper_lane:
            try:
                return await asyncio.wait_for(_run_one_algo(algo_id), ALGO_TIMEOUT_SECONDS)
            except Exception:
                logger.warning("Algo tick failed for algo_id=%s", algo_id, exc_info=True)
                return False

    async def precheck(algo_id: int) -> bool:
        async with paper_lane:
            try:
                await asyncio.wait_for(_precheck_entry_margin(algo_id, today_ist_str), ALGO_TIMEOUT_SECONDS)
            except Exception:
                logger.warning("Pre-entry margin check failed for algo_id=%s", algo_id, exc_info=True)
            return False

    started = []
    jobs = [("algo", i, guarded) for i in sorted(due_ids, key=lambda i: (i not in live_ids, i))]
    jobs += [("precheck", i, precheck) for i in presync_ids]
    for kind, algo_id, run in jobs:
        key = (kind, algo_id)
        if key in _RUNNING:
            continue
        task = asyncio.create_task(run(algo_id))
        _RUNNING[key] = task
        task.add_done_callback(lambda _t, k=key: _RUNNING.pop(k, None))
        started.append(task)
    if started:
        await asyncio.wait(started, timeout=None if wait_all else TICK_WAIT_SECONDS)
    # Anything still running counts as activity, so the loop keeps its fast pace.
    return len(jobs) - len(started) + sum(1 for t in started if not t.done() or t.result())
