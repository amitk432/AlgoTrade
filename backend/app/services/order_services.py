from app.repositories import order_repository
from app.trading import execution_engine


async def place_paper_order(session, request):
    return await execution_engine.place_paper_order(session, request)


async def history(session):
    return await order_repository.recent(session)
