import asyncio
from datetime import UTC, date, datetime
from typing import Annotated

import httpx
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select

from app.core.security import Account
from app.db.database import LOCK_ALGO, try_xact_lock
from app.db.dependencies import Database
from app.integrations.delta_exchange.client import (
    public_btc_option_tickers,
    public_btc_spot,
    public_max_leverage,
    public_option_tickers,
    public_xaut_spot,
)
from app.models.algo_models import AlgoStrategy, AlgoTradeCycle
from app.schemas.portfolio_schemas import (
    CloseAllPositionsRequest,
    ClosePositionRequest,
    EditOrderRequest,
    LiveStraddleOrderRequest,
    LotBalancePreviewRequest,
    PlaceOrderRequest,
)
from app.services import portfolio_services
from app.services.algo_engine import record_live_exit_orders
from app.services.email_notifications import fire_action_email
from app.services.idempotency import IdempotencyHeader, run_once
from app.services.lot_balancer import (
    balance_ce_to_pe,
    balance_pe_to_ce,
    expected_leg_lots,
    split_total_lots,
)
from app.services.trading_permissions import TradingBlocked, allowed, permission_for

router = APIRouter(prefix="/portfolio")


@router.get("/overview")
async def get_overview(account: Account, db: Database):
    return await portfolio_services.portfolio_overview(account, db=db)


@router.get("/day/{day}")
async def get_day_detail(day: date, account: Account, db: Database):
    return await portfolio_services.portfolio_day_detail(account, day, db=db)


@router.get("/active")
async def get_active(account: Account, db: Database):
    return await portfolio_services.active_trades(account, db=db)


@router.post("/active/send-ai-email")
async def send_active_ai_email(account: Account, db: Database):
    return await portfolio_services.send_active_trade_ai_email(account, db=db)


@router.get("/intraday")
async def get_intraday(
    account: Account,
    db: Database,
    date_ist: Annotated[date | None, Query(alias="date")] = None,
    symbol: Annotated[str | None, Query(max_length=64)] = None,
):
    return await portfolio_services.intraday_tracking(
        db, account, target_date=date_ist, symbol=symbol
    )


@router.post("/track-now")
async def track_now(account: Account, db: Database):
    snap = await portfolio_services.capture_active_snapshot(db, account, force=True)
    return {"captured": snap is not None, "snapshot": snap}


@router.get("/history")
async def get_history(
    account: Account,
    db: Database,
    start_date: Annotated[date | None, Query()] = None,
    end_date: Annotated[date | None, Query()] = None,
    symbol: Annotated[str | None, Query(max_length=64)] = None,
    side: Annotated[str | None, Query(pattern="^(buy|sell)$")] = None,
    contract_type: Annotated[str | None, Query(max_length=64)] = None,
):
    return await portfolio_services.trade_history(
        account,
        start_date=start_date,
        end_date=end_date,
        symbol=symbol,
        side=side,
        contract_type=contract_type,
        db=db,
    )


@router.post("/orders", status_code=201)
async def place_order(payload: PlaceOrderRequest, account: Account, idempotency_key: IdempotencyHeader = None):
    return await run_once(account, idempotency_key, "place_order", payload, lambda: _place_order(payload, account))


async def _place_order(payload: PlaceOrderRequest, account):
    client = portfolio_services.require_delta_client(account)
    if payload.leverage is not None:
        await client.set_leverage(payload.product_id, payload.leverage)
    body: dict = {
        "product_id": payload.product_id,
        "side": payload.side,
        "size": payload.size,
        "order_type": payload.order_type,
        "reduce_only": payload.reduce_only,
    }
    if payload.limit_price is not None:
        body["limit_price"] = str(payload.limit_price)
    order = await client.place_order(body)
    sym = str(order.get("product_symbol") or f"#{payload.product_id}")
    is_xaut = "XAUT" in sym.upper() or "XAUUSD" in sym.upper()
    entry_ist = datetime.now(UTC).astimezone(portfolio_services.IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    order_spot = None
    try:
        order_spot = await (public_xaut_spot() if is_xaut else public_btc_spot())
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        order_spot = None
    fire_action_email(
        account,
        event_type="TRADE EXECUTED",
        title=f"Live order submitted · {payload.side.upper()} {sym}",
        subtitle=f"{payload.order_type.replace('_', ' ').title()} for {payload.size} contract(s) on {sym}.",
        mode="LIVE",
        spot_usd=order_spot,
        details={
            "Product ID": payload.product_id,
            "Symbol": sym,
            "Side": payload.side.upper(),
            "Size": payload.size,
            "Order Type": payload.order_type,
            "Limit Price": payload.limit_price if payload.limit_price is not None else "Market",
            "Entry Time (IST)": entry_ist,
            "Leverage": f"{payload.leverage}x" if payload.leverage is not None else "Default",
            "Reduce Only": "Yes" if payload.reduce_only else "No",
            "Order ID": order.get("id") or "—",
        },
    )
    return {"order": order}


@router.put("/orders/{order_id}")
async def edit_order(order_id: int, payload: EditOrderRequest, account: Account):
    client = portfolio_services.require_delta_client(account)
    body: dict = {"id": order_id, "product_id": payload.product_id}
    if payload.limit_price is not None:
        body["limit_price"] = str(payload.limit_price)
    if payload.size is not None:
        body["size"] = payload.size
    return {"order": await client.edit_order(body)}


@router.delete("/orders/{order_id}")
async def cancel_order(
    order_id: int,
    product_id: Annotated[int, Query(gt=0)],
    account: Account,
):
    client = portfolio_services.require_delta_client(account)
    return {"cancelled": await client.cancel_order(order_id, product_id)}


@router.post("/positions/close-all")
async def close_all_positions(payload: CloseAllPositionsRequest, account: Account, db: Database):
    """Close the confirmed account-wide position snapshot using reduce-only market orders."""
    mode = await permission_for(account)()
    if not allowed(mode, "place_order", reduce_only=True):
        raise TradingBlocked(mode, "place_order")
    client = portfolio_services.require_delta_client(account)
    owner = portfolio_services.owner_key_for(account)
    algos = (await db.scalars(select(AlgoStrategy).where(
        AlgoStrategy.owner_key == owner, AlgoStrategy.execution_mode == "live",
    ).order_by(AlgoStrategy.id))).all()
    for algo in algos:
        if not await try_xact_lock(db, LOCK_ALGO, algo.id):
            raise HTTPException(409, "A live algo is evaluating. Refresh positions and retry shortly.")
    positions = portfolio_services._enrich_positions(await client.margined_positions(), {})
    actual = {int(p["product_id"]): p["size"] for p in positions if p.get("product_id")}
    expected = {p.product_id: p.size for p in payload.positions}
    if len(expected) != len(payload.positions) or len(actual) != len(positions) or actual != expected:
        raise HTTPException(409, "Open positions changed since confirmation. Refresh and confirm the current positions.")
    submitted = await portfolio_services.close_all_active_positions(client, positions, tag="manual-all")
    portfolio_services.record_exit_reason(db, account, submitted, "Manual close all positions requested from Portfolio.")
    accepted = {p["product_id"] for p in submitted}
    failures = [p["symbol"] for p in positions if p["product_id"] not in accepted]

    # Associate unambiguous exit orders with their live cycles for exact fee/PNL reconciliation.
    cycles = (await db.scalars(select(AlgoTradeCycle).where(
        AlgoTradeCycle.owner_key == owner, AlgoTradeCycle.mode == "live",
        AlgoTradeCycle.status == "open",
    ))).all()
    algo_by_id = {a.id: a for a in algos}
    for cycle in cycles:
        symbols = (cycle.call_symbol, cycle.put_symbol)
        own = [p for p in positions if p["symbol"] in symbols]
        if not own or cycle.algo_id not in algo_by_id:
            continue
        algo = algo_by_id[cycle.algo_id]
        overlap = any(other.id != cycle.id and (
            other.call_symbol in symbols or other.put_symbol in symbols
        ) for other in cycles)
        if not overlap and all(-expected_leg_lots(cycle, p["symbol"]) <= p["size"] < 0 for p in own):
            record_live_exit_orders(cycle, [p for p in submitted if p["symbol"] in symbols], datetime.now(UTC))
        if all(p["product_id"] in accepted for p in own):
            cycle.close_reason = "Manual close all positions requested from Portfolio."
            algo.last_status = "exit_pending"
            algo.last_message = "Portfolio close orders submitted; awaiting exchange fills."
    await db.flush()
    return {"requested": len(positions), "submitted": len(submitted), "failed_symbols": failures}


class BreakevenRequest(BaseModel):
    enabled: bool = True


@router.post("/positions/breakeven")
async def set_positions_breakeven(payload: BreakevenRequest, account: Account, db: Database):
    """Enable or disable fee-only breakeven stop-loss across all open live positions."""
    if not payload.enabled:
        account.balance_protection_breakeven_enabled = False
        account.balance_protection_locked_floor_usd = None
        account.balance_protection_peak_pnl_usd = None
        await db.flush()
        return {"enabled": False, "fee_floor_usd": None, "position_count": 0}

    client = portfolio_services.require_delta_client(account)
    positions = portfolio_services._enrich_positions(await client.margined_positions(), {})
    if not positions:
        raise HTTPException(400, "No open positions to protect at breakeven.")
    est_fees = round(portfolio_services._estimate_positions_roundtrip_fee_usd(positions), 4)
    total_upnl = round(sum(float(p.get("unrealized_pnl_usd") or 0.0) for p in positions), 4)
    account.balance_protection_breakeven_enabled = True
    account.balance_protection_breakeven_activation_usd = "0"
    account.balance_protection_breakeven_unit = "usd"
    account.balance_protection_breakeven_profit_usd = "0"
    account.balance_protection_locked_floor_usd = est_fees
    account.balance_protection_peak_pnl_usd = max(total_upnl, 0.0)
    if hasattr(account, "balance_protection_position_key"):
        account.balance_protection_position_key = portfolio_services._position_set_key(positions)
    await db.flush()
    return {
        "enabled": True,
        "fee_floor_usd": round(est_fees, 2),
        "position_count": len(positions),
        "unrealized_pnl_usd": round(total_upnl, 2),
    }


@router.post("/positions/close")
async def close_position(payload: ClosePositionRequest, account: Account, db: Database, idempotency_key: IdempotencyHeader = None):
    return await run_once(account, idempotency_key, "close_position", payload, lambda: _close_position(payload, account, db), protective=True)


async def _close_position(payload: ClosePositionRequest, account, db: Database):
    client = portfolio_services.require_delta_client(account)
    close_side = "sell" if payload.current_size > 0 else "buy"
    size = min(payload.close_size or abs(payload.current_size), abs(payload.current_size))
    matched_pos: list[dict] = []
    try:
        raw_pos = await client.margined_positions()
        target_raw = [p for p in raw_pos if int(p.get("product_id") or 0) == payload.product_id and portfolio_services._num(p.get("size")) != 0]
        if target_raw:
            t_sym = str(target_raw[0].get("product_symbol") or (target_raw[0].get("product") or {}).get("symbol") or "").upper()
            tickers = await (public_option_tickers("XAUT") if "XAUT" in t_sym else public_btc_option_tickers()) if ("-BTC-" in t_sym or "-XAUT-" in t_sym) else []
            t_map = {t["symbol"]: t for t in tickers if t.get("symbol")}
            matched_pos = portfolio_services._enrich_positions(target_raw, t_map)
            await portfolio_services._attach_position_entry_meta(db, account, matched_pos, client)
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        matched_pos = []

    body: dict = {
        "product_id": payload.product_id,
        "side": close_side,
        "size": size,
        "order_type": payload.order_type,
        "reduce_only": True,
    }
    if payload.limit_price is not None:
        body["limit_price"] = str(payload.limit_price)
    order = await client.place_order(body)
    portfolio_services.record_exit_reason(db, account, [{"order": order}], "Manual close requested from Portfolio.")
    sym = str(order.get("product_symbol") or (matched_pos[0].get("symbol") if matched_pos else f"#{payload.product_id}"))
    is_xaut = "XAUT" in sym.upper() or "XAUUSD" in sym.upper()
    close_spot = matched_pos[0].get("spot_price") if matched_pos else None
    if close_spot is None:
        try:
            close_spot = await (public_xaut_spot() if is_xaut else public_btc_spot())
        except (httpx.HTTPError, HTTPException, ValueError, TypeError):
            close_spot = None
    close_pnl = None
    close_fees = None
    if matched_pos:
        ratio = min(1.0, abs(float(size)) / max(1.0, abs(float(matched_pos[0].get("size") or size))))
        close_pnl = round(float(matched_pos[0].get("unrealized_pnl_usd") or 0.0) * ratio, 2)
        close_fees = round(portfolio_services._estimate_positions_roundtrip_fee_usd(matched_pos) * ratio, 2)
    exit_ist = datetime.now(UTC).astimezone(portfolio_services.IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    close_details: dict = {
        "Product ID": payload.product_id,
        "Symbol": sym,
        "Close Side": close_side.upper(),
        "Closed Size": size,
        "Order Type": payload.order_type,
        "Order ID": order.get("id") or "—",
        "Exit Time (IST)": exit_ist,
    }
    if matched_pos and matched_pos[0].get("entry_time_ist"):
        close_details["Entry Time (IST)"] = matched_pos[0]["entry_time_ist"]
    fire_action_email(
        account,
        event_type="POSITION CLOSED",
        title=f"Position closed · {sym}",
        subtitle=f"Submitted reduce-only {close_side.upper()} order for {size} contract(s).",
        mode="LIVE",
        pnl_usd=close_pnl,
        fees_usd=close_fees,
        spot_usd=close_spot,
        positions=matched_pos or None,
        details=close_details,
    )
    return {"order": order}


def _ticker_balance_price(ticker: dict, source: str = "mark") -> float:
    q = ticker.get("quotes") or {}
    bid = portfolio_services._num(q.get("best_bid"))
    mark = portfolio_services._num(ticker.get("mark_price"))
    return (bid if bid > 0 else mark) if source == "bid" else (mark if mark > 0 else bid)


@router.post("/lot-balance/preview")
async def preview_lot_balance(payload: LotBalancePreviewRequest, account: Account):
    _ = account
    ce_prem = payload.ce_premium
    pe_prem = payload.pe_premium
    contract_value = 0.001
    call_symbol = None
    put_symbol = None
    if ce_prem is None or pe_prem is None:
        tickers = await (public_option_tickers("XAUT") if payload.symbol == "XAUT" else public_btc_option_tickers())
        by_pid = {int(t["product_id"]): t for t in tickers if t.get("product_id") is not None}
        if payload.call_product_id and payload.call_product_id in by_pid:
            ct = by_pid[payload.call_product_id]
            call_symbol = ct.get("symbol")
            ce_prem = ce_prem or _ticker_balance_price(ct, payload.price_source)
            contract_value = portfolio_services._num(ct.get("contract_value"), contract_value)
        if payload.put_product_id and payload.put_product_id in by_pid:
            pt = by_pid[payload.put_product_id]
            put_symbol = pt.get("symbol")
            pe_prem = pe_prem or _ticker_balance_price(pt, payload.price_source)
            contract_value = portfolio_services._num(pt.get("contract_value"), contract_value)
    if not ce_prem or not pe_prem:
        raise HTTPException(400, "Valid CE and PE premiums are required to calculate lot balance.")
    try:
        if payload.mode == "ce_to_pe":
            if not payload.base_lots:
                raise ValueError("base_lots is required for ce_to_pe preview.")
            res = balance_ce_to_pe(payload.base_lots, ce_prem, pe_prem, contract_value=contract_value)
        elif payload.mode == "pe_to_ce":
            if not payload.base_lots:
                raise ValueError("base_lots is required for pe_to_ce preview.")
            res = balance_pe_to_ce(payload.base_lots, ce_prem, pe_prem, contract_value=contract_value)
        else:
            if not payload.total_lots:
                raise ValueError("total_lots is required for total_split preview.")
            res = split_total_lots(payload.total_lots, ce_prem, pe_prem, contract_value=contract_value)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {**res.to_dict(), "call_symbol": call_symbol, "put_symbol": put_symbol, "price_source": payload.price_source}


@router.post("/straddle", status_code=201)
async def place_straddle(payload: LiveStraddleOrderRequest, account: Account, idempotency_key: IdempotencyHeader = None):
    return await run_once(account, idempotency_key, "place_straddle", payload, lambda: _place_straddle(payload, account))


async def _place_straddle(payload: LiveStraddleOrderRequest, account):
    client = portfolio_services.require_delta_client(account)
    use_balancing = payload.normalize_lots
    balanced_info: dict | None = None
    ct = pt = None
    if use_balancing or payload.max_leverage:
        btc_tickers, xaut_tickers = await asyncio.gather(
            public_btc_option_tickers(),
            public_option_tickers("XAUT"),
            return_exceptions=True,
        )
        combined_tickers = []
        if not isinstance(btc_tickers, BaseException):
            combined_tickers.extend(btc_tickers)
        if not isinstance(xaut_tickers, BaseException):
            combined_tickers.extend(xaut_tickers)
        by_pid = {int(t["product_id"]): t for t in combined_tickers if t.get("product_id") is not None}
        ct = by_pid.get(payload.call_product_id)
        pt = by_pid.get(payload.put_product_id)
        if not ct or not pt:
            raise HTTPException(400, "Could not fetch live option quotes for these contracts. No order was placed.")
    if use_balancing:
        total = payload.total_lots if payload.total_lots is not None else int(payload.size or 0) * 2
        ce_prem = _ticker_balance_price(ct, payload.normalize_price_source)
        pe_prem = _ticker_balance_price(pt, payload.normalize_price_source)
        cv = portfolio_services._num(ct.get("contract_value"), 0.001)
        try:
            res = split_total_lots(total, ce_prem, pe_prem, contract_value=cv)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        call_size, put_size = res.ce_lots, res.pe_lots
        balanced_info = res.to_dict()
    else:
        call_size = put_size = int(payload.size or 0)

    leverages = [payload.leverage, payload.leverage]
    if payload.max_leverage:
        found = await asyncio.gather(public_max_leverage(ct["symbol"]), public_max_leverage(pt["symbol"]))
        leverages = [lev or payload.leverage for lev in found]  # unknown: keep what is set on Delta
    await asyncio.gather(*(
        client.set_leverage(pid, lev)
        for pid, lev in zip((payload.call_product_id, payload.put_product_id), leverages, strict=True) if lev
    ))

    call_body: dict = {
        "product_id": payload.call_product_id,
        "side": payload.side,
        "size": call_size,
        "order_type": payload.order_type,
        "reduce_only": payload.reduce_only,
    }
    put_body: dict = {
        "product_id": payload.put_product_id,
        "side": payload.side,
        "size": put_size,
        "order_type": payload.order_type,
        "reduce_only": payload.reduce_only,
    }
    if payload.call_limit_price is not None:
        call_body["limit_price"] = str(payload.call_limit_price)
    if payload.put_limit_price is not None:
        put_body["limit_price"] = str(payload.put_limit_price)
    call_order, put_order = await asyncio.gather(
        client.place_order(call_body),
        client.place_order(put_body),
        return_exceptions=True,
    )
    failed = [r for r in (call_order, put_order) if isinstance(r, BaseException)]
    if failed:
        # Never leave one naked leg: undo the leg that was accepted (reduce-only market close, or cancel a resting limit).
        undo: list[str] = []
        for body, res in ((call_body, call_order), (put_body, put_order)):
            if isinstance(res, BaseException):
                continue
            try:
                if payload.order_type == "market_order":
                    await client.place_order(
                        {
                            "product_id": body["product_id"],
                            "side": "buy" if payload.side == "sell" else "sell",
                            "size": body["size"],
                            "order_type": "market_order",
                            "reduce_only": True,
                        }
                    )
                    undo.append(f"closed #{body['product_id']}")
                elif res.get("id"):
                    await client.cancel_order(int(res["id"]), body["product_id"])
                    undo.append(f"cancelled #{body['product_id']}")
            except Exception as exc:  # noqa: BLE001 - report every failure to the user
                undo.append(f"FAILED to undo #{body['product_id']}: {exc}")
        raise HTTPException(
            502,
            f"Straddle not placed: {failed[0]}. Accepted leg handling: {', '.join(undo) or 'none accepted'}. "
            "Verify positions on Delta.",
        )
    call_sym = str(call_order.get("product_symbol") or f"#{payload.call_product_id}")
    put_sym = str(put_order.get("product_symbol") or f"#{payload.put_product_id}")
    is_xaut = "XAUT" in f"{call_sym} {put_sym}".upper()
    entry_ist = datetime.now(UTC).astimezone(portfolio_services.IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    straddle_positions: list[dict] | None = None
    straddle_spot: float | None = None
    straddle_fees: float | None = None
    try:
        tickers = await (public_option_tickers("XAUT") if is_xaut else public_btc_option_tickers())
        by_pid = {int(t["product_id"]): t for t in tickers if t.get("product_id") is not None}
        straddle_spot = next((portfolio_services._num(t.get("spot_price")) for t in tickers if t.get("spot_price")), None)
        raw_legs = []
        for pid, ord_obj, leg_lots in (
            (payload.call_product_id, call_order, call_size),
            (payload.put_product_id, put_order, put_size),
        ):
            signed_sz = -abs(int(leg_lots)) if payload.side == "sell" else abs(int(leg_lots))
            t = by_pid.get(pid, {})
            fill_px = portfolio_services._num(ord_obj.get("average_fill_price") or ord_obj.get("limit_price") or t.get("mark_price"))
            raw_legs.append(
                {
                    "product_id": pid,
                    "product_symbol": ord_obj.get("product_symbol") or t.get("symbol") or f"#{pid}",
                    "size": signed_sz,
                    "entry_price": fill_px,
                    "mark_price": portfolio_services._num(t.get("mark_price") or fill_px),
                    "contract_value": portfolio_services._num(t.get("contract_value"), 0.001),
                }
            )
        t_by_sym = {t["symbol"]: t for t in tickers if t.get("symbol")}
        straddle_positions = portfolio_services._enrich_positions(raw_legs, t_by_sym)
        for p_leg in straddle_positions:
            p_leg["entry_time_ist"] = entry_ist
            p_leg["entry_spot_usd"] = round(straddle_spot, 2) if straddle_spot else None
        straddle_fees = portfolio_services._estimate_positions_roundtrip_fee_usd(straddle_positions)
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        straddle_positions = None

    bp_on = bool(getattr(account, "balance_protection_enabled", False))
    bp_raw = float(getattr(account, "balance_protection_max_loss_usd", 0) or 0)
    bp_floor = -abs(bp_raw) if (bp_on and getattr(account, "balance_protection_max_loss_unit", "usd") == "usd" and bp_raw > 0) else None
    size_desc = f"{call_size} CE / {put_size} PE (balanced)" if use_balancing else f"{call_size} lots each (fixed)"
    fire_action_email(
        account,
        event_type="STRADDLE EXECUTED",
        title=f"Live straddle executed · {payload.side.upper()} {'XAUT' if is_xaut else 'BTC'}",
        subtitle=f"Submitted {call_sym} and {put_sym} legs ({size_desc}).",
        mode="LIVE",
        pnl_usd=0.0 if straddle_positions else None,
        fees_usd=straddle_fees,
        floor_pnl_usd=bp_floor,
        spot_usd=straddle_spot,
        positions=straddle_positions,
        details={
            "Call Symbol": call_sym,
            "Put Symbol": put_sym,
            "Side": payload.side.upper(),
            "Call / Put Lots": size_desc,
            "Lot Balancing": "Enabled (Equal premium · Mark)" if use_balancing else "Disabled (Fixed equal lots)",
            "Order Type": payload.order_type,
            "Entry Time (IST)": entry_ist,
            "Leverage": f"{payload.leverage}x" if payload.leverage is not None else "Default",
            "Call Order ID": call_order.get("id") or "—",
            "Put Order ID": put_order.get("id") or "—",
        },
    )
    return {"call_order": call_order, "put_order": put_order, "lot_balance": balanced_info}
