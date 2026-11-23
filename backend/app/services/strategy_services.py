from app.repositories import strategy_repository


async def history(session):
    return await strategy_repository.recent(session)
