from fastapi import APIRouter

from app.db.dependencies import Database
from app.schemas.trade_schemas import TradeView
from app.services import trade_services

router = APIRouter(prefix="/trades")


@router.get("", response_model=list[TradeView])
async def history(session: Database):
    return await trade_services.history(session)
