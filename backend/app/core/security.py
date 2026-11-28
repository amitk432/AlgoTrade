from secrets import compare_digest
from typing import Annotated

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import settings
from app.db.dependencies import Database
from app.models.user_models import User
from app.repositories import user_repository
from app.services import user_services
from app.services.auth_service import user_has_valid_operator_token

bearer = HTTPBearer(
    description="Paste the session or operator access_token value here."
)
Credentials = Annotated[HTTPAuthorizationCredentials, Depends(bearer)]


def token_value(credentials: Credentials) -> str:
    value = credentials.credentials.strip()
    if value[:7].lower() == "bearer ":
        value = value[7:].strip()
    return value


Token = Annotated[str, Depends(token_value)]


def is_operator(token: str) -> bool:
    return compare_digest(
        token.encode(), settings.api_token.get_secret_value().encode()
    )


async def account(token: Token, session: Database) -> User | None:
    if is_operator(token):
        return None
    digest = user_services.digest(token)
    user = await user_repository.user_for_session_digest(session, digest)
    if user is None:
        user = await user_services.identify(session, token)
    if user is None:
        raise HTTPException(
            401, "Invalid bearer token", headers={"WWW-Authenticate": "Bearer"}
        )
    return user


Account = Annotated[User | None, Depends(account)]


def authorize(token: Token):
    if not is_operator(token):
        raise HTTPException(403, "Workspace operator token required for this action")


def authorize_operator_or_user(account: Account) -> User | None:
    if account is not None and not user_has_valid_operator_token(account):
        raise HTTPException(403, "Add a valid operator token in Profile for this action")
    return account


def authorize_workspace(account: Account) -> User | None:
    """Allow any signed-in user or headless API_TOKEN operator."""
    return account
