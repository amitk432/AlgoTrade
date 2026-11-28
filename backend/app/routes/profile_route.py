from fastapi import APIRouter, HTTPException

from app.core.security import Account, is_operator
from app.db.dependencies import Database
from app.integrations.delta_exchange.authentication import verify_delta_credentials
from app.schemas.auth_schemas import GoogleCallbackRequest, SupabaseTokenRequest
from app.schemas.profile_schemas import (
    DeltaKeyRequest,
    OperatorTokenRequest,
    PasswordChangeRequest,
    ProfileUpdateRequest,
)
from app.services import auth_service
from app.services.delta_credentials import (
    credential_status,
    encrypt_delta_pair,
    encrypt_secret,
    load_credentials,
    mask_key,
    remove_credentials,
    save_credentials,
)

router = APIRouter(prefix="/profile")


def _operator_virtual_profile():
    status = credential_status()
    creds = load_credentials() if status["configured"] else None
    return {
        "id": 0,
        "name": "Workspace Operator",
        "email": None,
        "email_verified": True,
        "google_linked": False,
        "avatar_url": None,
        "phone": None,
        "timezone": "Asia/Kolkata",
        "preferred_currency": "USD",
        "default_lot_size": 100,
        "default_capital_usd": "100",
        "default_stop_loss_usd": "30",
        "default_take_profit_usd": "30",
        "delta_configured": status["configured"],
        "delta_key_hint": mask_key(creds[0]) if creds else None,
        "operator_configured": True,
        "operator_valid": True,
        "role": "operator",
    }


@router.get("")
def get_profile(account: Account):
    if account is None:
        return _operator_virtual_profile()
    return auth_service.user_summary(account)


@router.put("")
async def update_profile(payload: ProfileUpdateRequest, account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with an email or Google account to edit personal profile fields.")
    if payload.name is not None:
        account.name = payload.name
    if "phone" in payload.model_fields_set:
        account.phone = payload.phone
    if "avatar_url" in payload.model_fields_set:
        account.avatar_url = payload.avatar_url
    if payload.timezone is not None:
        account.timezone = payload.timezone
    if payload.preferred_currency is not None:
        account.preferred_currency = payload.preferred_currency
    if payload.default_lot_size is not None:
        account.default_lot_size = payload.default_lot_size
    if payload.default_capital_usd is not None:
        account.default_capital_usd = str(payload.default_capital_usd)
    if payload.default_stop_loss_usd is not None:
        account.default_stop_loss_usd = str(payload.default_stop_loss_usd)
        account.default_stop_loss = None
    if payload.default_take_profit_usd is not None:
        account.default_take_profit_usd = str(payload.default_take_profit_usd)
        account.default_take_profit = None
    if payload.default_stop_loss is not None:
        account.default_stop_loss = payload.default_stop_loss.model_dump(mode="json")
    if payload.default_take_profit is not None:
        account.default_take_profit = payload.default_take_profit.model_dump(mode="json")
    await db.flush()
    return auth_service.user_summary(account)


@router.put("/password")
async def update_password(payload: PasswordChangeRequest, account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Workspace operator sessions do not use a user password.")
    if account.password_hash and (
        not payload.current_password
        or not auth_service.verify_password(
            payload.current_password, account.password_hash
        )
    ):
        raise HTTPException(400, "Current password is incorrect.")
    account.password_hash = auth_service.hash_password(payload.new_password)
    await db.flush()
    return {"status": "password_updated"}


@router.put("/delta-key")
async def save_delta_key(payload: DeltaKeyRequest, account: Account, db: Database):
    key, secret = await verify_delta_credentials(
        payload.api_key.get_secret_value(),
        payload.api_secret.get_secret_value(),
    )
    if account is None:
        save_credentials(key, secret)
        return _operator_virtual_profile()
    encrypted, hint = encrypt_delta_pair(key, secret)
    account.delta_key_encrypted = encrypted
    account.delta_key_hint = hint
    await db.flush()
    return auth_service.user_summary(account)


@router.delete("/delta-key")
async def delete_delta_key(account: Account, db: Database):
    if account is None:
        remove_credentials()
        return _operator_virtual_profile()
    account.delta_key_encrypted = None
    account.delta_key_hint = None
    await db.flush()
    return auth_service.user_summary(account)


@router.put("/operator-token")
async def save_operator_token(payload: OperatorTokenRequest, account: Account, db: Database):
    raw = payload.token.get_secret_value().strip()
    if not is_operator(raw):
        raise HTTPException(422, "Invalid workspace operator token.")
    if account is None:
        return _operator_virtual_profile()
    account.operator_token_encrypted = encrypt_secret(raw)
    await db.flush()
    return auth_service.user_summary(account)


@router.delete("/operator-token")
async def delete_operator_token(account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account to remove an attached operator token.")
    account.operator_token_encrypted = None
    await db.flush()
    return auth_service.user_summary(account)


@router.post("/google/link")
async def link_google(payload: GoogleCallbackRequest, account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account first.")
    auth_service.verify_oauth_state(payload.state)
    profile = await auth_service.exchange_google_code(payload.code, payload.redirect_uri)
    account.google_sub = str(profile["sub"])
    if profile.get("picture") and not account.avatar_url:
        account.avatar_url = profile["picture"]
    await db.flush()
    return auth_service.user_summary(account)


@router.post("/supabase/link")
async def link_supabase_google(payload: SupabaseTokenRequest, account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account first.")
    profile = await auth_service.verify_supabase_access_token(payload.access_token)
    account.supabase_uid = profile["sub"]
    if profile.get("picture") and not account.avatar_url:
        account.avatar_url = profile["picture"]
    await db.flush()
    return auth_service.user_summary(account)


@router.delete("/google/link")
async def unlink_google(account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account first.")
    if not account.password_hash:
        raise HTTPException(400, "Set an email password before unlinking Google sign-in.")
    account.google_sub = None
    account.supabase_uid = None
    await db.flush()
    return auth_service.user_summary(account)
