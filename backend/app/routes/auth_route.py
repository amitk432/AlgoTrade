from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse

from app.core.security import Account, Token, is_operator
from app.db.dependencies import Database
from app.repositories import user_repository
from app.schemas.auth_schemas import (
    EmailOnlyRequest,
    GoogleCallbackRequest,
    LoginRequest,
    ResetPasswordRequest,
    SignupRequest,
    SupabasePkceRequest,
    SupabaseTokenRequest,
    VerifyEmailRequest,
)
from app.services import auth_service

router = APIRouter(prefix="/auth")


@router.get("/session")
def session(account: Account):
    is_op = account is None or auth_service.user_has_valid_operator_token(account)
    user = auth_service.user_summary(account) if account is not None else auth_service.operator_virtual_profile()
    return {
        "role": "operator" if is_op else "user",
        "is_operator": is_op,
        "user": user,
        # Real app-side trading permission (read_only | close_only | live), not a hardcoded label.
        "execution": user["trading_mode"],
    }


@router.get("/providers")
async def providers():
    return await auth_service.google_config()


@router.post("/signup", status_code=201)
async def signup(payload: SignupRequest, db: Database):
    existing = await user_repository.by_email(db, payload.email)
    if existing is not None and existing.email_verified:
        raise HTTPException(409, "An account with this email already exists. Sign in instead.")
    pw_hash = await auth_service.hash_password_async(payload.password)
    if existing is not None:
        existing.name = payload.name
        existing.password_hash = pw_hash
    else:
        await user_repository.save(
            db,
            name=payload.name,
            email=payload.email,
            email_verified=False,
            password_hash=pw_hash,
        )
    delivery = await auth_service.issue_otp(db, payload.email, "signup_verify")
    return {
        "status": "verification_required",
        "email": payload.email,
        "message": "Enter the 6-digit verification code sent to your email.",
        **delivery,
    }


@router.post("/verify-email")
async def verify_email(payload: VerifyEmailRequest, db: Database):
    user = await user_repository.by_email(db, payload.email)
    if user is None:
        raise HTTPException(404, "No account found for this email.")
    await auth_service.consume_otp(db, payload.email, "signup_verify", payload.otp)
    user.email_verified = True
    token = await auth_service.issue_session_token(db, user, label="email-verify")
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth_service.user_summary(user),
    }


@router.post("/resend-otp")
async def resend_otp(payload: EmailOnlyRequest, db: Database):
    user = await user_repository.by_email(db, payload.email)
    if user is None:
        raise HTTPException(404, "No account found for this email.")
    if user.email_verified:
        return {"status": "already_verified", "message": "Email is already verified."}
    delivery = await auth_service.issue_otp(db, payload.email, "signup_verify")
    return {
        "status": "sent",
        "email": payload.email,
        **delivery,
    }


@router.post("/login")
async def login(payload: LoginRequest, db: Database):
    user = await user_repository.by_email(db, payload.email)
    if not await auth_service.check_password(payload.password, user):
        raise HTTPException(401, "Invalid email or password.")
    if not user.email_verified:
        delivery = await auth_service.issue_otp(db, payload.email, "signup_verify")
        return JSONResponse(
            status_code=403,
            content={
                "detail": "Email is not verified yet. Enter the OTP sent to your email.",
                "needs_verification": True,
                "email": payload.email,
                **delivery,
            },
        )
    token = await auth_service.issue_session_token(db, user, label="email-login")
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth_service.user_summary(user),
    }


@router.post("/forgot-password")
async def forgot_password(payload: EmailOnlyRequest, db: Database):
    user = await user_repository.by_email(db, payload.email)
    if user is None:
        return {"status": "sent", "message": "If an account exists for that email, a reset OTP has been sent."}
    delivery = await auth_service.issue_otp(db, payload.email, "password_reset")
    return {"status": "sent", "email": payload.email, **delivery}


@router.post("/reset-password")
async def reset_password(payload: ResetPasswordRequest, db: Database):
    user = await user_repository.by_email(db, payload.email)
    if user is None:
        raise HTTPException(404, "No account found for this email.")
    await auth_service.consume_otp(db, payload.email, "password_reset", payload.otp)
    user.password_hash = await auth_service.hash_password_async(payload.new_password)
    user.email_verified = True
    await user_repository.revoke_all_sessions(db, user.id)  # an attacker's old session must not survive recovery
    token = await auth_service.issue_session_token(db, user, label="password-reset")
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth_service.user_summary(user),
    }


@router.post("/logout")
async def logout(token: Token, db: Database):
    if not is_operator(token):
        await user_repository.revoke_session_digest(db, auth_service.digest(token))
    return {"status": "logged_out"}


@router.get("/google/url")
async def google_url(
    redirect_uri: str | None = Query(default=None, max_length=512),
    mode: str = Query(default="login"),
):
    return await auth_service.build_google_authorize_payload(redirect_uri, mode=mode)


async def _link_by_email(db, email: str, provider_verified: bool):
    """Find a local account to link an OAuth login to, without enabling pre-account takeover.

    If the local account's email was never verified, whoever created it (possibly an attacker who signed up
    with the victim's email) must not keep access: drop that password and revoke its sessions.
    """
    user = await user_repository.by_email(db, email)
    if user is None:
        return None
    if not provider_verified:
        raise HTTPException(403, "Your sign-in provider has not verified this email; verify it there first.")
    if not user.email_verified:
        user.password_hash = None
        await user_repository.revoke_all_sessions(db, user.id)
    return user


async def _login_with_supabase_profile(db: Database, profile: dict) -> dict:
    sub = profile["sub"]
    email = profile["email"]
    user = await user_repository.by_supabase_uid(db, sub)
    if user is None:
        user = await _link_by_email(db, email, bool(profile["email_verified"]))
    if user is None:
        user = await user_repository.save(
            db,
            name=profile["name"],
            email=email,
            email_verified=profile["email_verified"],
            supabase_uid=sub,
            avatar_url=profile.get("picture"),
        )
    else:
        user.supabase_uid = sub
        user.email_verified = user.email_verified or profile["email_verified"]
        if profile.get("picture") and not user.avatar_url:
            user.avatar_url = profile["picture"]
    token = await auth_service.issue_session_token(db, user, label="supabase-google")
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth_service.user_summary(user),
    }


@router.post("/supabase/callback")
async def supabase_callback(payload: SupabaseTokenRequest, db: Database):
    profile = await auth_service.verify_supabase_access_token(payload.access_token)
    return await _login_with_supabase_profile(db, profile)


@router.post("/supabase/pkce")
async def supabase_pkce_callback(payload: SupabasePkceRequest, db: Database):
    profile = await auth_service.exchange_supabase_pkce_code(payload.code, payload.code_verifier)
    return await _login_with_supabase_profile(db, profile)


@router.post("/google/callback")
async def google_callback(payload: GoogleCallbackRequest, db: Database):
    mode = auth_service.verify_oauth_state(payload.state)
    profile = await auth_service.exchange_google_code(payload.code, payload.redirect_uri)
    google_sub = str(profile["sub"])
    email = str(profile["email"]).lower().strip()
    user = await user_repository.by_google_sub(db, google_sub)
    if user is None:
        user = await _link_by_email(db, email, bool(profile.get("email_verified", False)))
    if user is None:
        user = await user_repository.save(
            db,
            name=str(profile.get("name") or email.split("@", 1)[0])[:120],
            email=email,
            email_verified=bool(profile.get("email_verified", True)),
            google_sub=google_sub,
            avatar_url=profile.get("picture"),
        )
    else:
        user.google_sub = google_sub
        user.email_verified = user.email_verified or bool(profile.get("email_verified", True))
        if profile.get("picture") and not user.avatar_url:
            user.avatar_url = profile["picture"]
    token = await auth_service.issue_session_token(db, user, label=f"google-{mode}")
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": auth_service.user_summary(user),
    }
