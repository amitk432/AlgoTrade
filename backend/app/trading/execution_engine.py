from app.trading.paper_broker import execute


async def place_paper_order(session, request):
    return await execute(session, request)
