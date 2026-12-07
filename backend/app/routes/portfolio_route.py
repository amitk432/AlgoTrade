import asyncio
from datetime import date
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query

from app.core.security import Account
from app.db.dependencies import Database
from app.schemas.portfolio_schemas import (
    ClosePositionRequest,
    EditOrderRequest,
    LiveStraddleOrderRequest,
    PlaceOrderRequest,
)
from app.services import portfolio_services
from app.services.email_notifications import fire_action_email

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
    )


@router.post("/orders", status_code=201)
async def place_order(payload: PlaceOrderRequest, account: Account):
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
    fire_action_email(
        account,
        event_type="TRADE EXECUTED",
        title=f"Live Order Submitted · {payload.side.upper()}",
        subtitle=f"{payload.order_type.replace('_', ' ').title()} for {payload.size} contract(s) on product #{payload.product_id}.",
        mode="LIVE",
        details={
            "Product ID": payload.product_id,
            "Symbol": order.get("product_symbol") or f"#{payload.product_id}",
            "Side": payload.side.upper(),
            "Size": payload.size,
            "Order Type": payload.order_type,
            "Limit Price": payload.limit_price if payload.limit_price is not None else "Market",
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


@router.post("/positions/close")
async def close_position(payload: ClosePositionRequest, account: Account):
    client = portfolio_services.require_delta_client(account)
    close_side = "sell" if payload.current_size > 0 else "buy"
    size = min(payload.close_size or abs(payload.current_size), abs(payload.current_size))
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
    fire_action_email(
        account,
        event_type="POSITION CLOSED",
        title=f"Position Closed · Product #{payload.product_id}",
        subtitle=f"Submitted reduce-only {close_side.upper()} order for {size} contract(s).",
        mode="LIVE",
        details={
            "Product ID": payload.product_id,
            "Symbol": order.get("product_symbol") or f"#{payload.product_id}",
            "Close Side": close_side.upper(),
            "Closed Size": size,
            "Order Type": payload.order_type,
            "Order ID": order.get("id") or "—",
        },
    )
    return {"order": order}


@router.post("/straddle", status_code=201)
async def place_straddle(payload: LiveStraddleOrderRequest, account: Account):
    client = portfolio_services.require_delta_client(account)
    if payload.leverage is not None:
        await asyncio.gather(
            client.set_leverage(payload.call_product_id, payload.leverage),
            client.set_leverage(payload.put_product_id, payload.leverage),
        )
    call_body: dict = {
        "product_id": payload.call_product_id,
        "side": payload.side,
        "size": payload.size,
        "order_type": payload.order_type,
        "reduce_only": payload.reduce_only,
    }
    put_body: dict = {
        "product_id": payload.put_product_id,
        "side": payload.side,
        "size": payload.size,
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
                            "size": payload.size,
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
    fire_action_email(
        account,
        event_type="STRADDLE EXECUTED",
        title=f"Live Straddle Executed · {payload.side.upper()}",
        subtitle=f"Submitted Call (#{payload.call_product_id}) and Put (#{payload.put_product_id}) legs for {payload.size} lots each.",
        mode="LIVE",
        details={
            "Call Symbol": call_order.get("product_symbol") or f"#{payload.call_product_id}",
            "Put Symbol": put_order.get("product_symbol") or f"#{payload.put_product_id}",
            "Side": payload.side.upper(),
            "Lots Per Leg": payload.size,
            "Order Type": payload.order_type,
            "Leverage": f"{payload.leverage}x" if payload.leverage is not None else "Default",
            "Call Order ID": call_order.get("id") or "—",
            "Put Order ID": put_order.get("id") or "—",
        },
    )
    return {"call_order": call_order, "put_order": put_order}
