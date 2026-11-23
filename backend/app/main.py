from fastapi import Depends, FastAPI

from app.core.logging import configure_logging
from app.core.security import authorize
from app.routes import (
    auth_route,
    backtest_route,
    market_route,
    order_route,
    position_route,
    strategy_route,
    trade_route,
    user_route,
    websocket_route,
)

configure_logging()
app = FastAPI(title="Delta Research Terminal")
app.include_router(user_route.router, prefix="/api")
app.include_router(
    market_route.router, prefix="/api", dependencies=[Depends(authorize)]
)
app.include_router(
    strategy_route.router, prefix="/api", dependencies=[Depends(authorize)]
)
app.include_router(order_route.router, prefix="/api", dependencies=[Depends(authorize)])
app.include_router(
    position_route.router, prefix="/api", dependencies=[Depends(authorize)]
)
app.include_router(trade_route.router, prefix="/api", dependencies=[Depends(authorize)])
app.include_router(
    backtest_route.router, prefix="/api", dependencies=[Depends(authorize)]
)
app.include_router(auth_route.router, prefix="/api")
app.include_router(websocket_route.router, prefix="/api")


@app.get("/health")
def health():
    return {"status": "ok"}
