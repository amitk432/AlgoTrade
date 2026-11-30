from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.core.security import Account
from app.db.dependencies import Database
from app.services import dashboard_service

router = APIRouter(prefix="/dashboard")


class DashboardAiRequest(BaseModel):
    question: str | None = Field(default=None, max_length=1000)


@router.get("/summary")
async def get_summary(account: Account, db: Database):
    return await dashboard_service.get_dashboard_summary(db, account)


@router.post("/ai-insights")
async def get_ai_insights(payload: DashboardAiRequest, account: Account, db: Database):
    return await dashboard_service.generate_dashboard_ai_insights(
        db,
        account,
        question=payload.question,
    )
