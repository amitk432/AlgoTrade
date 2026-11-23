from app.repositories import market_repository


async def history(session):
    return await market_repository.recent(session)
