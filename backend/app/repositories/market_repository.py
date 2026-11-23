from sqlalchemy import select

from app.models.market_models import Market


async def recent(session):
    result = await session.scalars(select(Market).order_by(Market.id.desc()).limit(100))
    return result.all()


async def save(session, **values):
    row = Market(**values)
    session.add(row)
    await session.flush()
    return row
