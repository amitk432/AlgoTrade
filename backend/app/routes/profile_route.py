from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app.core.security import Account, is_operator
from app.db.dependencies import Database
from app.integrations.delta_exchange.authentication import verify_delta_credentials
from app.integrations.delta_exchange.client import DeltaClient
from app.models.user_models import AuditEvent
from app.schemas.auth_schemas import (
    GoogleCallbackRequest,
    SupabasePkceRequest,
    SupabaseTokenRequest,
)
from app.schemas.profile_schemas import (
    DeltaKeyRequest,
    NvidiaNimRequest,
    OperatorTokenRequest,
    PasswordChangeRequest,
    ProfileUpdateRequest,
    SmtpConfigRequest,
)
from app.services import auth_service
from app.services.algo_engine import note_margin_mode
from app.services.delta_credentials import (
    encrypt_delta_pair,
    encrypt_secret,
    remove_credentials,
    resolve_user_delta_credentials,
    save_credentials,
)
from app.services.email_notifications import (
    send_account_digest_email,
    send_action_email,
)
from app.services.nvidia_nim import (
    load_operator_nim,
    remove_operator_nim,
    save_operator_nim,
    verify_nim_key,
)
from app.services.portfolio_services import owner_key_for
from app.services.trading_permissions import (
    LIVE,
    LIVE_CONFIRMATION,
    TradingBlocked,
    normalize_mode,
    permission_for,
)

router = APIRouter(prefix="/profile")


def _operator_virtual_profile():
    return auth_service.operator_virtual_profile()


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
    if payload.default_leverage is not None:
        account.default_leverage = payload.default_leverage
    if payload.default_margin_mode is not None:
        account.default_margin_mode = payload.default_margin_mode
    if payload.default_expiry_mode is not None:
        account.default_expiry_mode = payload.default_expiry_mode
    if payload.default_entry_time_ist is not None:
        account.default_entry_time_ist = payload.default_entry_time_ist
    if payload.default_exit_time_ist is not None:
        account.default_exit_time_ist = payload.default_exit_time_ist
    if payload.default_fee_bps is not None:
        account.default_fee_bps = str(payload.default_fee_bps)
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
    if payload.balance_protection_max_loss_usd is not None:
        account.balance_protection_max_loss_usd = str(payload.balance_protection_max_loss_usd)
    if payload.balance_protection_max_loss_unit is not None:
        account.balance_protection_max_loss_unit = payload.balance_protection_max_loss_unit
    if payload.balance_protection_breakeven_activation_usd is not None:
        account.balance_protection_breakeven_activation_usd = str(payload.balance_protection_breakeven_activation_usd)
    if payload.balance_protection_breakeven_unit is not None:
        account.balance_protection_breakeven_unit = payload.balance_protection_breakeven_unit
    if payload.balance_protection_breakeven_profit_usd is not None:
        account.balance_protection_breakeven_profit_usd = str(payload.balance_protection_breakeven_profit_usd)
    if payload.balance_protection_trail_activation_usd is not None:
        account.balance_protection_trail_activation_usd = str(payload.balance_protection_trail_activation_usd)
    if payload.balance_protection_trail_activate_unit is not None:
        account.balance_protection_trail_activate_unit = payload.balance_protection_trail_activate_unit
    if payload.balance_protection_trail_offset_usd is not None:
        account.balance_protection_trail_offset_usd = str(payload.balance_protection_trail_offset_usd)
    if payload.balance_protection_trail_offset_unit is not None:
        account.balance_protection_trail_offset_unit = payload.balance_protection_trail_offset_unit
    if payload.balance_protection_breakeven_enabled is not None:
        if payload.balance_protection_breakeven_enabled and not account.delta_key_encrypted:
            raise HTTPException(
                400,
                "Add and activate your Delta Exchange India API key before enabling Portfolio Breakeven.",
            )
        account.balance_protection_breakeven_enabled = payload.balance_protection_breakeven_enabled
    if payload.balance_protection_trailing_enabled is not None:
        if payload.balance_protection_trailing_enabled and not account.delta_key_encrypted:
            raise HTTPException(
                400,
                "Add and activate your Delta Exchange India API key before enabling Portfolio Trailing Stop Loss.",
            )
        account.balance_protection_trailing_enabled = payload.balance_protection_trailing_enabled
    if payload.balance_protection_enabled is not None:
        if payload.balance_protection_enabled and not account.delta_key_encrypted:
            raise HTTPException(
                400,
                "Add and activate your Delta Exchange India API key before enabling Portfolio Balance Protection.",
            )
        account.balance_protection_enabled = payload.balance_protection_enabled
    if not account.balance_protection_breakeven_enabled and not account.balance_protection_trailing_enabled:
        account.balance_protection_peak_pnl_usd = None
        account.balance_protection_locked_floor_usd = None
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
    account.balance_protection_enabled = False
    await db.flush()
    return auth_service.user_summary(account)


class MarginModeRequest(BaseModel):
    margin_mode: Literal["portfolio", "cross", "isolated"]


@router.get("/margin-mode")
async def get_account_margin_mode(account: Account):
    """Read-only: the margin mode Delta reports for this account (None when it doesn't say)."""
    creds = resolve_user_delta_credentials(account)
    if creds is None:
        raise HTTPException(400, "Connect your Delta Exchange API key first.")
    profile = await DeltaClient(*creds, permission=permission_for(account)).account_profile()
    return {"margin_mode": profile.get("margin_mode")}


@router.put("/margin-mode")
async def set_account_margin_mode(payload: MarginModeRequest, account: Account, db: Database):
    """Switch the whole Delta account's margin mode now (live trading must be on)."""
    creds = resolve_user_delta_credentials(account)
    if creds is None:
        raise HTTPException(400, "Connect your Delta Exchange API key before changing the margin mode.")
    mode = payload.margin_mode
    try:
        got = await DeltaClient(*creds, permission=permission_for(account)).set_margin_mode(mode)
    except TradingBlocked as exc:
        raise HTTPException(403, "Turn on LIVE TRADING to change the Delta account margin mode.") from exc
    if got != mode:
        raise HTTPException(502, f"Delta reported {got or 'no'} margin mode instead of {mode}.")
    note_margin_mode(owner_key_for(account), mode)
    if account is not None:
        db.add(AuditEvent(user_id=account.id, owner_key=owner_key_for(account), kind="margin_mode_changed", detail=mode))
        await db.flush()
    return {"margin_mode": got}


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


@router.put("/nvidia-nim")
async def save_nvidia_nim(payload: NvidiaNimRequest, account: Account, db: Database):
    raw_key = payload.api_key.get_secret_value().strip() if payload.api_key else ""
    next_model = payload.model
    verified_key: str | None = None
    hint: str | None = None

    if raw_key:
        verified_key, hint = await verify_nim_key(raw_key, next_model)
    elif account is None:
        cur_key, _ = load_operator_nim()
        if not cur_key and not next_model:
            raise HTTPException(422, "Enter your NVIDIA NIM API key or select a model.")
    elif not account.nvidia_nim_key_encrypted and not next_model:
        raise HTTPException(422, "Enter your NVIDIA NIM API key or select a model.")

    if account is None:
        save_operator_nim(verified_key, next_model)
        return _operator_virtual_profile()

    if verified_key is not None:
        account.nvidia_nim_key_encrypted = encrypt_secret(verified_key)
        account.nvidia_nim_key_hint = hint
    if next_model is not None:
        account.nvidia_nim_model = next_model
    await db.flush()
    return auth_service.user_summary(account)


@router.delete("/nvidia-nim")
async def delete_nvidia_nim(account: Account, db: Database):
    if account is None:
        remove_operator_nim()
        return _operator_virtual_profile()
    account.nvidia_nim_key_encrypted = None
    account.nvidia_nim_key_hint = None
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


@router.post("/supabase/pkce-link")
async def link_supabase_pkce_google(payload: SupabasePkceRequest, account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account first.")
    profile = await auth_service.exchange_supabase_pkce_code(payload.code, payload.code_verifier)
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


@router.put("/smtp")
async def save_smtp_config(payload: SmtpConfigRequest, account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account to configure SMTP notifications.")
    account.smtp_enabled = payload.smtp_enabled
    account.smtp_host = payload.smtp_host
    account.smtp_port = payload.smtp_port
    account.smtp_user = payload.smtp_user
    account.smtp_from = payload.smtp_from
    account.smtp_to = payload.smtp_to
    account.smtp_use_tls = payload.smtp_use_tls
    account.digest_email_enabled = payload.digest_email_enabled
    account.digest_interval_minutes = payload.digest_interval_minutes
    account.digest_time_ist = payload.digest_time_ist
    if payload.smtp_password is not None:
        raw_pw = payload.smtp_password.get_secret_value().strip()
        if raw_pw:
            account.smtp_password_encrypted = encrypt_secret(raw_pw)
    await db.flush()
    return auth_service.user_summary(account)


@router.post("/smtp/test")
async def test_smtp_config(account: Account):
    if account is None:
        raise HTTPException(400, "Sign in with a user account to test SMTP notifications.")
    if not getattr(account, "smtp_host", None):
        raise HTTPException(400, "Save your SMTP host and credentials before sending a test email.")
    was_enabled = bool(account.smtp_enabled)
    account.smtp_enabled = True
    try:
        sent = await send_action_email(
            account,
            event_type="TEST NOTIFICATION",
            title="Email alerts connected",
            subtitle="Your Delta Research account is verified to receive responsive trade, protection, incident, and digest alerts.",
            mode="LIVE" if account.delta_key_encrypted else "PAPER",
            details={
                "Recipient": account.smtp_to or account.email,
                "SMTP Server": f"{account.smtp_host}:{account.smtp_port}",
                "TLS": "Enabled" if account.smtp_use_tls else "Disabled",
                "Alerts": "Trade Entry, Exit Debriefs, Floor Locks, Balance Protection, Incidents, Account Digests",
            },
            raise_on_error=True,
        )
    except Exception as exc:
        raise HTTPException(502, f"SMTP test failed: {exc}") from exc
    finally:
        account.smtp_enabled = was_enabled
    if not sent:
        raise HTTPException(400, "SMTP configuration is incomplete.")
    recipient = account.smtp_to or account.email
    return {"status": "sent", "to": recipient, "recipient": recipient}


@router.post("/smtp/digest-now")
async def send_digest_now(account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account to send an account digest.")
    if not getattr(account, "smtp_host", None):
        raise HTTPException(400, "Save your SMTP host and credentials before sending an account digest.")
    was_enabled = bool(account.smtp_enabled)
    account.smtp_enabled = True
    try:
        sent = await send_account_digest_email(db, account, raise_on_error=True)
    except Exception as exc:
        raise HTTPException(502, f"Account digest email failed: {exc}") from exc
    finally:
        account.smtp_enabled = was_enabled
    if not sent:
        raise HTTPException(400, "SMTP configuration is incomplete.")
    recipient = account.smtp_to or account.email
    return {"status": "sent", "to": recipient, "recipient": recipient}


@router.delete("/smtp")
async def delete_smtp_config(account: Account, db: Database):
    if account is None:
        raise HTTPException(400, "Sign in with a user account.")
    account.smtp_enabled = False
    account.smtp_host = None
    account.smtp_port = 587
    account.smtp_user = None
    account.smtp_password_encrypted = None
    account.smtp_from = None
    account.smtp_to = None
    account.smtp_use_tls = True
    account.digest_email_enabled = False
    account.digest_interval_minutes = 60
    account.digest_time_ist = "09:00"
    await db.flush()
    return auth_service.user_summary(account)


class TradingModeRequest(BaseModel):
    mode: Literal["read_only", "close_only", "live"]
    confirmation: str | None = None


@router.put("/trading-mode")
async def set_trading_mode(payload: TradingModeRequest, account: Account, db: Database):
    """Change this account's app-side trading permission. Enabling LIVE requires typed confirmation and a working key."""
    if account is None:
        raise HTTPException(400, "Operator trading mode is set by the OPERATOR_TRADING_MODE environment variable.")
    if payload.mode == LIVE:
        if (payload.confirmation or "").strip() != LIVE_CONFIRMATION:
            raise HTTPException(400, f'Type "{LIVE_CONFIRMATION}" to enable live trading.')
        if not account.delta_key_encrypted:
            raise HTTPException(400, "Connect your own Delta Exchange API key before enabling live trading.")
        creds = resolve_user_delta_credentials(account)
        if creds is None:
            raise HTTPException(400, "Your saved Delta key could not be decrypted; re-enter it.")
        await verify_delta_credentials(*creds)  # raises 422 with Delta's reason if the key does not work
    previous = normalize_mode(account.trading_mode)
    account.trading_mode = payload.mode
    if previous != payload.mode:
        db.add(
            AuditEvent(
                user_id=account.id,
                owner_key=owner_key_for(account),
                kind="trading_mode_changed",
                detail=f"{previous} -> {payload.mode}",
            )
        )
    await db.flush()
    return {"trading_mode": payload.mode, "previous": previous}
