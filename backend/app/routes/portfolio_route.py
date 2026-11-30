import asyncio
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Query

from app.core.security import Account
from app.db.dependencies import Database
from app.schemas.portfolio_schemas import (
    ClosePositionRequest,
    EditOrderRequest,
    LiveStraddleOrderRequest,
    PlaceOrderRequest,
)
from app.services import portfolio_services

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


@router.get("/option-chain")
async def get_option_chain(
    expiry: Annotated[date | None, Query()] = None,
):
    return await portfolio_services.live_option_chain(expiry=expiry)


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
    return {"order": await client.place_order(body)}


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
    return {"order": await client.place_order(body)}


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
    )
    return {"call_order": call_order, "put_order": put_order}
