from sqlalchemy import select

from app.models.trade_models import Trade


async def recent(session):
    result = await session.scalars(select(Trade).order_by(Trade.id.desc()).limit(100))
    return result.all()


async def save(session, **values):
    row = Trade(**values)
    session.add(row)
    await session.flush()
    return row
