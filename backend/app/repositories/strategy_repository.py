from sqlalchemy import func, select

from app.models.strategy_models import Strategy


async def recent(session):
    result = await session.scalars(
        select(Strategy).order_by(Strategy.id.desc()).limit(100)
    )
    return result.all()


async def save(session, **values):
    row = Strategy(**values)
    session.add(row)
    await session.flush()
    return row


async def get(session, strategy_id):
    return await session.get(Strategy, strategy_id)


async def built_in(session, *, kind, name):
    # Serialize automatic creation of the same strategy across worker processes.
    await session.execute(select(func.pg_advisory_xact_lock(func.hashtext(kind))))
    row = await session.scalar(
        select(Strategy).where(Strategy.kind == kind).order_by(Strategy.id).limit(1)
    )
    return row if row is not None else await save(session, name=name, kind=kind)
