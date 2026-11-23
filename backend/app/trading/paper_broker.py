from app.integrations.delta_exchange.market_data import quote
from app.repositories import order_repository, position_repository, trade_repository
from app.trading.position_manager import signed_quantity
from app.trading.risk_manager import check


async def execute(session, request):
    price = await quote(request.symbol)
    check(request.quantity, price)
    values = dict(**request.model_dump(), price=price)
    order = await order_repository.save(session, **values)
    await trade_repository.save(session, order_id=order.id, **values)
    await position_repository.adjust(
        session, request.symbol, signed_quantity(request.side, request.quantity)
    )
    return order
