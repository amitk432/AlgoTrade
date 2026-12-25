import asyncio
import base64
import hashlib
import hmac
import logging
from datetime import UTC, datetime, timedelta
from secrets import compare_digest, randbelow, token_urlsafe
from time import monotonic
from urllib.parse import urlencode

import httpx
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.fernet import InvalidToken
from fastapi import HTTPException

from app.core.config import settings
from app.repositories import user_repository
from app.services import mailer
from app.services.delta_credentials import decrypt_secret
from app.services.email_theme import otp_email
from app.services.trading_permissions import normalize_mode

logger = logging.getLogger(__name__)

OTP_TTL = timedelta(minutes=10)
MAX_OTP_ATTEMPTS = 5
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"


def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


# OWASP Argon2id minimum. Each hash holds 19 MiB, so only two run at once in the 224 MB API container.
# argon2-cffi rather than cryptography's Argon2id: it releases the GIL, so other requests keep running.
_ARGON2 = PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1)
_HASH_SLOTS = asyncio.Semaphore(2)


def hash_password(password: str) -> str:
    return _ARGON2.hash(password)


def verify_password(password: str, stored_hash: str | None) -> bool:
    if not stored_hash:
        return False
    if stored_hash.startswith("$argon2id$"):
        try:
            return _ARGON2.verify(stored_hash, password)
        except (VerificationError, InvalidHashError):
            return False
    # scrypt hashes from before 2026-12-25; sign-in replaces them.
    parts = stored_hash.split("$")
    if len(parts) != 6 or parts[0] != "scrypt":
        return False
    _, n, r, p, salt_hex, hash_hex = parts
    try:
        derived = hashlib.scrypt(
            password.encode(),
            salt=bytes.fromhex(salt_hex),
            n=int(n),
            r=int(r),
            p=int(p),
            dklen=32,
        )
    except ValueError:
        return False
    return compare_digest(derived, bytes.fromhex(hash_hex))


async def hash_password_async(password: str) -> str:
    async with _HASH_SLOTS:
        return await asyncio.to_thread(hash_password, password)


async def check_password(password: str, user) -> bool:
    """Verify off the event loop, upgrade an old hash, and take as long for an unknown account as for a known one."""
    stored = user.password_hash if user is not None else None
    async with _HASH_SLOTS:
        if not stored:
            await asyncio.to_thread(hash_password, password)
            return False
        ok = await asyncio.to_thread(verify_password, password, stored)
        if ok and (stored.startswith("scrypt$") or _ARGON2.check_needs_rehash(stored)):
            user.password_hash = await asyncio.to_thread(hash_password, password)
    return ok


def _state_secret() -> bytes:
    return (settings.auth_secret or settings.api_token).get_secret_value().encode()


def sign_oauth_state(mode: str = "login") -> str:
    nonce = token_urlsafe(16)
    exp = int((datetime.now(UTC) + timedelta(minutes=15)).timestamp())
    payload = f"{mode}:{exp}:{nonce}"
    sig = hmac.new(_state_secret(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}:{sig}"


def verify_oauth_state(state: str) -> str:
    parts = state.split(":")
    if len(parts) != 4:
        raise HTTPException(400, "Invalid Google OAuth state.")
    mode, exp_str, nonce, sig = parts
    payload = f"{mode}:{exp_str}:{nonce}"
    expected = hmac.new(_state_secret(), payload.encode(), hashlib.sha256).hexdigest()
    if not compare_digest(sig, expected):
        raise HTTPException(400, "Invalid Google OAuth signature.")
    try:
        exp = int(exp_str)
    except ValueError as error:
        raise HTTPException(400, "Malformed Google OAuth state.") from error
    if datetime.now(UTC).timestamp() > exp:
        raise HTTPException(400, "Google sign-in session expired. Please try again.")
    return mode


async def send_email_otp(email: str, code: str, purpose: str) -> dict:
    label = "verify your account" if purpose == "signup_verify" else "complete your request"
    subject = f"Delta Research Verification Code: {code}"
    body = (
        f"Your 6-digit verification code to {label} is: {code}\n\n"
        "This code expires in 10 minutes. If you did not request this, ignore this email."
    )
    if mailer.configured():
        try:
            await asyncio.to_thread(mailer.send_mail, email, subject, body, otp_email(code, label))
            return {"delivery": "email"}
        except Exception as error:
            logger.warning("OTP email delivery failed (%s): %s", purpose, type(error).__name__)
            raise HTTPException(502, "Could not send the verification email. Try again in a minute.") from error
    if not settings.dev_email_otp:
        logger.error("No SMTP server is configured, so %s codes cannot be sent", purpose)
        raise HTTPException(503, "Email is not set up on this server, so a verification code cannot be sent.")
    return {"delivery": "dev", "dev_otp": code}


async def issue_otp(session, email: str, purpose: str) -> dict:
    normalized = email.lower().strip()
    await user_repository.invalidate_open_otps(session, normalized, purpose)
    code = f"{randbelow(1_000_000):06d}"
    await user_repository.create_otp(
        session,
        email=normalized,
        purpose=purpose,
        code_digest=digest(f"{normalized}:{purpose}:{code}"),
        expires_at=datetime.now(UTC) + OTP_TTL,
    )
    return await send_email_otp(normalized, code, purpose)


async def _claim_otp_attempt(otp_id: int, now: datetime, *, expire: bool = False) -> int | None:
    """Count one guess in its OWN committed transaction, before the code is compared.

    The request session rolls back when the endpoint raises, so counting there never persisted
    (unlimited guesses). The conditional UPDATE also caps parallel guessing at MAX_OTP_ATTEMPTS.
    Returns the new attempt count, or None if the OTP is exhausted/consumed.
    """
    from sqlalchemy import update

    from app.db.database import sessions
    from app.models.user_models import EmailOtp

    async with sessions.begin() as tx:
        if expire:
            await tx.execute(update(EmailOtp).where(EmailOtp.id == otp_id).values(consumed_at=now))
            return None
        return await tx.scalar(
            update(EmailOtp)
            .where(EmailOtp.id == otp_id, EmailOtp.consumed_at.is_(None), EmailOtp.attempts < MAX_OTP_ATTEMPTS)
            .values(attempts=EmailOtp.attempts + 1)
            .returning(EmailOtp.attempts)
        )


async def consume_otp(session, email: str, purpose: str, code: str) -> None:
    normalized = email.lower().strip()
    otp = await user_repository.latest_open_otp(session, normalized, purpose)
    if otp is None:
        raise HTTPException(400, "No active OTP found. Request a new verification code.")
    now = datetime.now(UTC)
    exp = otp.expires_at if otp.expires_at.tzinfo else otp.expires_at.replace(tzinfo=UTC)
    if now > exp:
        await _claim_otp_attempt(otp.id, now, expire=True)
        raise HTTPException(400, "Verification code has expired. Request a new code.")
    if await _claim_otp_attempt(otp.id, now) is None:
        raise HTTPException(429, "Too many invalid attempts. Request a new verification code.")
    expected = digest(f"{normalized}:{purpose}:{code.strip()}")
    if not compare_digest(otp.code_digest, expected):
        raise HTTPException(400, "Invalid verification code.")
    otp.consumed_at = now


async def issue_session_token(session, user, label: str | None = None) -> str:
    raw = f"usr_{token_urlsafe(36)}"
    await user_repository.create_session(
        session,
        user_id=user.id,
        token_digest=digest(raw),
        expires_at=datetime.now(UTC) + timedelta(days=settings.session_ttl_days),
        label=label,
    )
    return raw


def user_has_valid_operator_token(user) -> bool:
    if user is None or not user.operator_token_encrypted:
        return False
    try:
        saved = decrypt_secret(user.operator_token_encrypted)
    except InvalidToken:
        return False
    if not saved:
        return False
    return compare_digest(saved.encode(), settings.api_token.get_secret_value().encode())


def operator_virtual_profile() -> dict:
    from app.services.delta_credentials import (
        credential_status,
        load_credentials,
        mask_key,
    )
    from app.services.nvidia_nim import load_operator_nim

    status = credential_status()
    creds = load_credentials() if status["configured"] else None
    nim_key, nim_model = load_operator_nim()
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
        "lot_balancing_enabled": False,
        "default_capital_usd": "100",
        "default_leverage": 50,
        "default_expiry_mode": "daily",
        "default_entry_time_ist": "23:00",
        "default_exit_time_ist": "09:00",
        "default_fee_bps": "1",
        "default_stop_loss_usd": "30",
        "default_take_profit_usd": "30",
        "delta_configured": status["configured"],
        "delta_key_hint": mask_key(creds[0]) if creds else None,
        "trading_mode": normalize_mode(settings.operator_trading_mode),
        "default_sl_tp_enabled": False,
        "balance_protection_enabled": False,
        "balance_protection_max_loss_usd": "50",
        "balance_protection_max_loss_unit": "usd",
        "balance_protection_breakeven_enabled": False,
        "balance_protection_breakeven_activation_usd": "20",
        "balance_protection_breakeven_unit": "percent",
        "balance_protection_breakeven_profit_usd": "1",
        "balance_protection_trailing_enabled": False,
        "balance_protection_trail_activation_usd": "20",
        "balance_protection_trail_activate_unit": "percent",
        "balance_protection_trail_offset_usd": "50",
        "balance_protection_trail_offset_unit": "percent",
        "balance_protection_peak_pnl_usd": None,
        "balance_protection_locked_floor_usd": None,
        "balance_protection_last_triggered_at": None,
        "balance_protection_last_reason": None,
        "nvidia_nim_configured": bool(nim_key),
        "nvidia_nim_key_hint": mask_key(nim_key) if nim_key else None,
        "nvidia_nim_model": nim_model,
        "operator_configured": True,
        "operator_valid": True,
        "role": "operator",
    }


def user_summary(user) -> dict | None:
    if user is None:
        return None
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "email_verified": user.email_verified,
        "google_linked": bool(user.google_sub or user.supabase_uid),
        "avatar_url": user.avatar_url,
        "phone": user.phone,
        "timezone": user.timezone,
        "preferred_currency": user.preferred_currency,
        "default_lot_size": user.default_lot_size,
        "lot_balancing_enabled": bool(getattr(user, "lot_balancing_enabled", False)),
        "default_capital_usd": user.default_capital_usd,
        "default_leverage": getattr(user, "default_leverage", 50) or 50,
        "default_expiry_mode": getattr(user, "default_expiry_mode", "daily") or "daily",
        "default_entry_time_ist": getattr(user, "default_entry_time_ist", "23:00") or "23:00",
        "default_exit_time_ist": getattr(user, "default_exit_time_ist", "09:00") or "09:00",
        "default_fee_bps": getattr(user, "default_fee_bps", "1.5") or "1.5",
        "default_stop_loss_usd": user.default_stop_loss_usd,
        "default_take_profit_usd": user.default_take_profit_usd,
        "default_stop_loss": user.default_stop_loss,
        "default_take_profit": user.default_take_profit,
        "delta_configured": bool(user.delta_key_encrypted),
        "delta_key_hint": user.delta_key_hint,
        "trading_mode": normalize_mode(getattr(user, "trading_mode", None)),
        "default_sl_tp_enabled": bool(getattr(user, "default_sl_tp_enabled", False) and user.delta_key_encrypted),
        "balance_protection_enabled": bool(user.balance_protection_enabled and user.delta_key_encrypted),
        "balance_protection_max_loss_usd": user.balance_protection_max_loss_usd or "50",
        "balance_protection_max_loss_unit": getattr(user, "balance_protection_max_loss_unit", None) or "usd",
        "balance_protection_breakeven_enabled": bool(getattr(user, "balance_protection_breakeven_enabled", False) and user.delta_key_encrypted),
        "balance_protection_breakeven_activation_usd": getattr(user, "balance_protection_breakeven_activation_usd", None) or "20",
        "balance_protection_breakeven_unit": getattr(user, "balance_protection_breakeven_unit", None) or "percent",
        "balance_protection_breakeven_profit_usd": getattr(user, "balance_protection_breakeven_profit_usd", None) or "1",
        "balance_protection_trailing_enabled": bool(getattr(user, "balance_protection_trailing_enabled", False) and user.delta_key_encrypted),
        "balance_protection_trail_activation_usd": getattr(user, "balance_protection_trail_activation_usd", None) or "20",
        "balance_protection_trail_activate_unit": getattr(user, "balance_protection_trail_activate_unit", None) or "percent",
        "balance_protection_trail_offset_usd": getattr(user, "balance_protection_trail_offset_usd", None) or "50",
        "balance_protection_trail_offset_unit": getattr(user, "balance_protection_trail_offset_unit", None) or "percent",
        "balance_protection_peak_pnl_usd": getattr(user, "balance_protection_peak_pnl_usd", None),
        "balance_protection_locked_floor_usd": getattr(user, "balance_protection_locked_floor_usd", None),
        "balance_protection_last_triggered_at": (
            user.balance_protection_last_triggered_at.isoformat()
            if user.balance_protection_last_triggered_at
            else None
        ),
        "balance_protection_last_reason": user.balance_protection_last_reason,
        "nvidia_nim_configured": bool(user.nvidia_nim_key_encrypted),
        "nvidia_nim_key_hint": user.nvidia_nim_key_hint,
        "nvidia_nim_model": user.nvidia_nim_model or settings.nvidia_nim_model,
        "email_alerts_enabled": bool(getattr(user, "email_alerts_enabled", True)),
        "email_service_ready": mailer.configured(),
        "email_sender": mailer.SENDER,
        "digest_email_enabled": bool(getattr(user, "digest_email_enabled", False)),
        "digest_interval_minutes": int(getattr(user, "digest_interval_minutes", 60) or 60),
        "digest_time_ist": getattr(user, "digest_time_ist", None) or "09:00",
        "digest_last_sent_at": (
            user.digest_last_sent_at.isoformat()
            if getattr(user, "digest_last_sent_at", None)
            else None
        ),
        "operator_configured": bool(user.operator_token_encrypted),
        "operator_valid": user_has_valid_operator_token(user),
        "role": user.role,
    }


_SUPA_SETTINGS_CACHE: tuple[float, float, bool] | None = None


async def supabase_google_enabled() -> bool:
    global _SUPA_SETTINGS_CACHE
    if not settings.next_public_supabase_url or not settings.next_public_supabase_publishable_key:
        return False
    now = monotonic()
    if _SUPA_SETTINGS_CACHE and now < _SUPA_SETTINGS_CACHE[0]:
        return _SUPA_SETTINGS_CACHE[2]
    enabled = False
    ttl = 60.0
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            resp = await client.get(
                f"{settings.next_public_supabase_url.rstrip('/')}/auth/v1/settings",
                headers={"apikey": settings.next_public_supabase_publishable_key},
            )
            if resp.status_code == 200:
                enabled = bool((resp.json().get("external") or {}).get("google"))
                ttl = 300.0
            elif resp.status_code in (401, 402, 403, 429):
                # Cache quota/restricted responses cleanly so login falls back immediately without hammering Supabase.
                enabled = False
                ttl = 300.0
    except httpx.HTTPError:
        enabled = False
        ttl = 60.0
    _SUPA_SETTINGS_CACHE = (now + ttl, now, enabled)
    return enabled


async def google_config() -> dict:
    direct_enabled = bool(settings.google_client_id and settings.google_client_secret)
    supa_google = await supabase_google_enabled()
    supa_configured = bool(settings.next_public_supabase_url and settings.next_public_supabase_publishable_key)
    return {
        "enabled": direct_enabled or supa_google,
        "direct_google": direct_enabled,
        "supabase_google": supa_google,
        "supabase_configured": supa_configured,
        "client_id": settings.google_client_id if direct_enabled else None,
        "redirect_uri": settings.google_redirect_uri,
        "smtp_configured": mailer.configured(),
    }


async def build_google_authorize_payload(redirect_uri: str | None = None, mode: str = "login") -> dict[str, str]:
    target_redirect = redirect_uri or settings.google_redirect_uri
    if await supabase_google_enabled():
        base = settings.next_public_supabase_url.rstrip("/")
        code_verifier = token_urlsafe(48)
        code_challenge = (
            base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest())
            .rstrip(b"=")
            .decode()
        )
        # Keep redirect_to clean without extra query params so Supabase exact-match Redirect URLs match reliably.
        clean_redirect = target_redirect.split("?", 1)[0].split("#", 1)[0]
        params = {
            "provider": "google",
            "redirect_to": clean_redirect,
            "code_challenge": code_challenge,
            "code_challenge_method": "s256",
        }
        return {
            "url": f"{base}/auth/v1/authorize?{urlencode(params)}",
            "code_verifier": code_verifier,
        }
    if settings.google_client_id and settings.google_client_secret:
        params = {
            "client_id": settings.google_client_id,
            "redirect_uri": target_redirect,
            "response_type": "code",
            "scope": "openid email profile",
            "access_type": "offline",
            "prompt": "select_account",
            "state": sign_oauth_state(mode),
        }
        return {"url": f"{GOOGLE_AUTH_URL}?{urlencode(params)}"}
    raise HTTPException(
        503,
        "Enable Google provider in Supabase Dashboard (Authentication → Providers → Google) or add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env.",
    )


async def build_google_authorize_url(redirect_uri: str | None = None, mode: str = "login") -> str:
    return (await build_google_authorize_payload(redirect_uri, mode=mode))["url"]


async def exchange_supabase_pkce_code(code: str, code_verifier: str) -> dict:
    if not settings.next_public_supabase_url or not settings.next_public_supabase_publishable_key:
        raise HTTPException(503, "Supabase Auth is not configured in .env.")
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.post(
            f"{settings.next_public_supabase_url.rstrip('/')}/auth/v1/token",
            params={"grant_type": "pkce"},
            headers={"apikey": settings.next_public_supabase_publishable_key},
            json={"auth_code": code, "code_verifier": code_verifier},
        )
    if resp.status_code >= 400:
        raise HTTPException(401, "Invalid or expired Supabase authorization code.")
    data = resp.json()
    access_token = data.get("access_token")
    if not access_token:
        raise HTTPException(401, "Supabase PKCE exchange did not return an access token.")
    return await verify_supabase_access_token(access_token)


async def verify_supabase_access_token(access_token: str) -> dict:
    if not settings.next_public_supabase_url or not settings.next_public_supabase_publishable_key:
        raise HTTPException(503, "Supabase Auth is not configured in .env.")
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(
            f"{settings.next_public_supabase_url.rstrip('/')}/auth/v1/user",
            headers={
                "apikey": settings.next_public_supabase_publishable_key,
                "Authorization": f"Bearer {access_token}",
            },
        )
    if resp.status_code >= 400:
        raise HTTPException(401, "Invalid or expired Supabase session token.")
    data = resp.json()
    if not data.get("id") or not data.get("email"):
        raise HTTPException(400, "Supabase user did not include an email address.")
    meta = data.get("user_metadata") or {}
    return {
        "sub": str(data["id"]),
        "email": str(data["email"]).lower().strip(),
        # only Supabase's own confirmation counts; user_metadata is client-writable at signup
        "email_verified": bool(data.get("email_confirmed_at")),
        "name": str(meta.get("full_name") or meta.get("name") or str(data["email"]).split("@", 1)[0])[:120],
        "picture": meta.get("avatar_url") or meta.get("picture"),
    }


async def exchange_google_code(code: str, redirect_uri: str | None = None) -> dict:
    if not settings.google_client_id or not settings.google_client_secret:
        raise HTTPException(
            503,
            "Google OAuth is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.",
        )
    target_redirect = redirect_uri or settings.google_redirect_uri
    async with httpx.AsyncClient(timeout=15) as client:
        token_resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret.get_secret_value(),
                "redirect_uri": target_redirect,
                "grant_type": "authorization_code",
            },
        )
        if token_resp.status_code >= 400:
            raise HTTPException(400, "Could not verify Google authorization code.")
        access_token = token_resp.json().get("access_token")
        if not access_token:
            raise HTTPException(400, "Google did not return an access token.")
        info_resp = await client.get(
            GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if info_resp.status_code >= 400:
            raise HTTPException(400, "Could not fetch Google user profile.")
        profile = info_resp.json()
    if not profile.get("sub") or not profile.get("email"):
        raise HTTPException(400, "Google account did not share an email address.")
    return profile
