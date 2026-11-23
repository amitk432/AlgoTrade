from fastapi import APIRouter

from app.db.dependencies import Database
from app.schemas.market_schemas import MarketView
from app.services import market_services

router = APIRouter(prefix="/markets")


@router.get("", response_model=list[MarketView])
async def history(session: Database):
    return await market_services.history(session)


from app.integrations.delta_exchange.market_data import quote
from app.repositories.market_repository import save


@router.post("/{symbol}", response_model=MarketView)
async def refresh(symbol: str, session: Database):
    return await save(session, symbol=symbol, price=await quote(symbol))


from datetime import date
from typing import Annotated, Literal

from fastapi import Query

from app.services.option_archive_services import page


@router.get("/btc-options")
def option_history(
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
    day: date | None = None,
    expiry: Literal["0", "1", "2", "3", "weekly", "monthly"] | None = None,
    option_type: Literal["CE", "PE"] | None = None,
    offset: Annotated[int, Query(ge=0)] = 0,
):
    return page(year, day.isoformat() if day else None, offset, expiry, option_type)
