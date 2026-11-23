from fastapi import APIRouter, HTTPException, Response

from app.core.security import Account
from app.db.dependencies import Database
from app.schemas.user_schemas import UserCreate, UserCreated, UserView
from app.services import user_services

router = APIRouter(prefix="/users", tags=["Users"])


@router.get("", response_model=list[UserView])
async def history(session: Database, account: Account):
    """List users visible to the caller. Registered users see their own account."""
    if account is not None:
        return [account]
    return await user_services.history(session)


@router.post("", response_model=UserCreated, status_code=201)
async def create_user(body: UserCreate, session: Database, response: Response):
    """Register a user and save the returned access_token for GET /api/users/me."""
    response.headers["Cache-Control"] = "no-store"
    return await user_services.create(session, body.name)


@router.get("/me", response_model=UserView)
async def current_user(account: Account):
    if account is None:
        raise HTTPException(
            403, "Use a registered user's access token for this profile"
        )
    return account
