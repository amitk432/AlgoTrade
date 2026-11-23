from fastapi import APIRouter

from app.db.dependencies import Database
from app.schemas.position_schemas import PositionView
from app.services import position_services

router = APIRouter(prefix="/positions")


@router.get("", response_model=list[PositionView])
async def history(session: Database):
    return await position_services.history(session)
