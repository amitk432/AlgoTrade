from secrets import compare_digest
from typing import Annotated

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import settings
from app.db.dependencies import Database
from app.models.user_models import User
from app.services import user_services

bearer = HTTPBearer(
    description="Paste the access_token value here. Swagger adds Bearer automatically."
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


def authorize(token: Token):
    if not is_operator(token):
        raise HTTPException(403, "Workspace operator token required for this action")


async def account(token: Token, session: Database) -> User | None:
    if is_operator(token):
        return None
    user = await user_services.identify(session, token)
    if user is None:
        raise HTTPException(
            401, "Invalid bearer token", headers={"WWW-Authenticate": "Bearer"}
        )
    return user


Account = Annotated[User | None, Depends(account)]
