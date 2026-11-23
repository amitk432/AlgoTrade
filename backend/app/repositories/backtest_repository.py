from sqlalchemy import select

from app.models.backtest_models import Backtest


async def recent(session):
    result = await session.scalars(
        select(Backtest).order_by(Backtest.id.desc()).limit(100)
    )
    return result.all()


async def save(session, **values):
    row = Backtest(**values)
    session.add(row)
    await session.flush()
    return row
