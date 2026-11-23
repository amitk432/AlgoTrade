from app.repositories import trade_repository


async def history(session):
    return await trade_repository.recent(session)
