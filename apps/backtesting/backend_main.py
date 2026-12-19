"""Dedicated Backtesting & Research FastAPI entrypoint (HP Server deployment).

Mounts ONLY:
- Auth
- Backtesting (BTC Options Straddle, Gold Options & Futures, MT5 Backtest & Connections)
- Delta Neutral research & historical replay
- System (Settings & Health)
- AI (NVIDIA NIM)

NO live Delta Exchange execution workers run on this server.
"""

from fastapi import Depends, FastAPI

from app.core.logging import configure_logging
from app.core.security import authorize, authorize_workspace
from app.routes import (
    ai_route,
    auth_route,
    backtest_route,
    delta_neutral_route,
    gold_route,
    mt5_algo_route,
    mt5_connection_route,
    mt5_route,
    profile_route,
    settings_route,
)

configure_logging()
app = FastAPI(title="Delta Research — Backtesting & Research Studio")

app.include_router(ai_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(backtest_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(gold_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(delta_neutral_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(mt5_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(mt5_connection_route.router, prefix="/api")
app.include_router(mt5_connection_route.agent_router, prefix="/api")
app.include_router(mt5_algo_route.router, prefix="/api")
app.include_router(mt5_algo_route.agent_router, prefix="/api")
app.include_router(profile_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(settings_route.router, prefix="/api", dependencies=[Depends(authorize)])
app.include_router(auth_route.router, prefix="/api")


@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "service": "backtesting"}
