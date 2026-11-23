from fastapi import APIRouter

from app.core.security import Account

router = APIRouter(prefix="/auth")


@router.get("/session")
def session(account: Account):
    return {"role": "operator" if account is None else "user", "execution": "paper"}
