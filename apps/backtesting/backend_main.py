"""HP research API. No order or connector endpoints."""

from fastapi import Depends, FastAPI

from app.core.logging import configure_logging
from app.core.observability import install
from app.core.security import authorize_workspace
from app.routes import (
    market_route,
    ai_route,
    auth_route,
    backtest_route,
    delta_neutral_route,
    gold_route,
    mt5_route,
    profile_route,
)

configure_logging()
app = FastAPI(title="Delta Research — Backtesting & Research Studio")
install(app)

app.include_router(ai_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(backtest_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(gold_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(delta_neutral_route.research, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(mt5_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(profile_route.shared, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(ai_route.research, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(market_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(auth_route.router, prefix="/api")


@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "service": "backtesting"}
