from app.repositories import position_repository


async def history(session):
    return await position_repository.recent(session)
