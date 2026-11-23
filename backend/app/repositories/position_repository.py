from sqlalchemy import select

from app.models.position_models import Position


async def recent(session):
    result = await session.scalars(
        select(Position).order_by(Position.id.desc()).limit(100)
    )
    return result.all()


async def save(session, **values):
    row = Position(**values)
    session.add(row)
    await session.flush()
    return row


from sqlalchemy.dialects.postgresql import insert


async def adjust(session, symbol, quantity):
    stmt = insert(Position).values(symbol=symbol, quantity=quantity)
    await session.execute(
        stmt.on_conflict_do_update(
            index_elements=[Position.symbol],
            set_={"quantity": Position.quantity + quantity},
        )
    )
