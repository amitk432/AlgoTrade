from datetime import UTC, datetime

from sqlalchemy import select, update

from app.models.user_models import EmailOtp, User, UserSession


async def recent(session):
    result = await session.scalars(select(User).order_by(User.id.desc()).limit(100))
    return result.all()


async def save(session, **values):
    row = User(**values)
    session.add(row)
    await session.flush()
    return row


async def by_id(session, user_id: int) -> User | None:
    return await session.scalar(select(User).where(User.id == user_id))


async def by_digest(session, digest: str) -> User | None:
    return await session.scalar(select(User).where(User.token_digest == digest))


async def by_email(session, email: str) -> User | None:
    return await session.scalar(select(User).where(User.email == email.lower().strip()))


async def by_google_sub(session, google_sub: str) -> User | None:
    return await session.scalar(select(User).where(User.google_sub == google_sub))


async def by_supabase_uid(session, supabase_uid: str) -> User | None:
    return await session.scalar(select(User).where(User.supabase_uid == supabase_uid))


async def create_session(session, *, user_id: int, token_digest: str, expires_at: datetime, label: str | None = None) -> UserSession:
    row = UserSession(
        user_id=user_id,
        token_digest=token_digest,
        label=label,
        expires_at=expires_at,
    )
    session.add(row)
    await session.flush()
    return row


async def user_for_session_digest(session, digest: str) -> User | None:
    now = datetime.now(UTC)
    stmt = (
        select(User)
        .join(UserSession, UserSession.user_id == User.id)
        .where(
            UserSession.token_digest == digest,
            UserSession.revoked_at.is_(None),
            UserSession.expires_at > now,
        )
    )
    return await session.scalar(stmt)


async def revoke_all_sessions(session, user_id: int, *, keep_digest: str = "") -> None:
    await session.execute(
        update(UserSession)
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None), UserSession.token_digest != keep_digest)
        .values(revoked_at=datetime.now(UTC))
    )


async def revoke_session_digest(session, digest: str) -> None:
    await session.execute(
        update(UserSession)
        .where(UserSession.token_digest == digest, UserSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )


async def invalidate_open_otps(session, email: str, purpose: str) -> None:
    await session.execute(
        update(EmailOtp)
        .where(EmailOtp.email == email, EmailOtp.purpose == purpose, EmailOtp.consumed_at.is_(None))
        .values(consumed_at=datetime.now(UTC))
    )


async def create_otp(session, *, email: str, purpose: str, code_digest: str, expires_at: datetime) -> EmailOtp:
    row = EmailOtp(email=email, purpose=purpose, code_digest=code_digest, expires_at=expires_at)
    session.add(row)
    await session.flush()
    return row


async def latest_open_otp(session, email: str, purpose: str) -> EmailOtp | None:
    stmt = (
        select(EmailOtp)
        .where(
            EmailOtp.email == email,
            EmailOtp.purpose == purpose,
            EmailOtp.consumed_at.is_(None),
        )
        .order_by(EmailOtp.id.desc())
        .limit(1)
    )
    return await session.scalar(stmt)
