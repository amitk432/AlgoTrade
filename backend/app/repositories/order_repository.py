from sqlalchemy import select

from app.models.order_models import Order


async def recent(session):
    result = await session.scalars(select(Order).order_by(Order.id.desc()).limit(100))
    return result.all()


async def save(session, **values):
    row = Order(**values)
    session.add(row)
    await session.flush()
    return row
