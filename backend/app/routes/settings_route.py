from fastapi import APIRouter
from pydantic import BaseModel, SecretStr

from app.integrations.delta_exchange.authentication import verify_delta_credentials
from app.services.delta_credentials import (
    credential_status,
    remove_credentials,
    save_credentials,
)

router = APIRouter(prefix="/settings/delta")


class DeltaCredentials(BaseModel):
    api_key: SecretStr
    api_secret: SecretStr


@router.get("")
def status():
    return credential_status()


@router.put("")
async def connect(payload: DeltaCredentials):
    key, secret = await verify_delta_credentials(
        payload.api_key.get_secret_value(),
        payload.api_secret.get_secret_value(),
    )
    save_credentials(key, secret)
    return credential_status()


@router.delete("")
def disconnect():
    remove_credentials()
    return credential_status()
