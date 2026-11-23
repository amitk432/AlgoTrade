from fastapi import APIRouter

from app.db.dependencies import Database
from app.schemas.order_schemas import OrderView
from app.services import order_services

router = APIRouter(prefix="/orders")


@router.get("", response_model=list[OrderView])
async def history(session: Database):
    return await order_services.history(session)


from app.schemas.order_schemas import PaperOrder
from app.services.order_services import place_paper_order


@router.post("", response_model=OrderView)
async def place(request: PaperOrder, session: Database):
    return await place_paper_order(session, request)
