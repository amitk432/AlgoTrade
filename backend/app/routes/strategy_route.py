from typing import Literal

from fastapi import APIRouter

from app.db.dependencies import Database
from app.repositories.strategy_repository import save
from app.schemas.strategy_schemas import StrategyView
from app.services import strategy_services

router = APIRouter(prefix="/strategies")


@router.get("", response_model=list[StrategyView])
async def history(session: Database):
    return await strategy_services.history(session)


@router.post("", response_model=StrategyView)
async def create(
    name: str,
    kind: Literal["moving_average", "rsi", "btc_atm_straddle"],
    session: Database,
):
    return await save(session, name=name, kind=kind)
