from sqlalchemy import select

from app.models.user_models import User


async def recent(session):
    result = await session.scalars(select(User).order_by(User.id.desc()).limit(100))
    return result.all()


async def save(session, **values):
    row = User(**values)
    session.add(row)
    await session.flush()
    return row


async def by_digest(session, digest):
    return await session.scalar(select(User).where(User.token_digest == digest))
