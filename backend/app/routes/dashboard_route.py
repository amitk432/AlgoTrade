
from fastapi import APIRouter

from app.core.security import Account
from app.db.dependencies import Database
from app.services import dashboard_service

router = APIRouter(prefix="/dashboard")


@router.get("/summary")
async def get_summary(account: Account, db: Database):
    return await dashboard_service.get_dashboard_summary(db, account)
