"""Oracle trading API and connector endpoints."""

from typing import Literal

from fastapi import Depends, FastAPI

from app.core.logging import configure_logging
from app.core.observability import install
from app.core.security import Account, authorize, authorize_workspace
from app.routes import (
    market_route,
    ai_route,
    algo_route,
    mt5_algo_route,
    mt5_connection_route,
    delta_neutral_route,
    auth_route,
    dashboard_route,
    portfolio_route,
    profile_route,
    settings_route,
)
from app.services.email_notifications import flush_emails_on_shutdown

configure_logging()
app = FastAPI(title="Delta Research — Algo Trading Engine", lifespan=flush_emails_on_shutdown)
install(app)

for module in (mt5_connection_route, mt5_algo_route):
    app.include_router(module.router, prefix="/api")
    app.include_router(module.agent_router, prefix="/api")
app.include_router(delta_neutral_route.trading, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(ai_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(algo_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(dashboard_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(portfolio_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(profile_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(settings_route.router, prefix="/api", dependencies=[Depends(authorize)])
app.include_router(market_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(auth_route.router, prefix="/api")


@app.get("/api/gold/options/chain", dependencies=[Depends(authorize_workspace)])
async def gold_options_chain(account: Account, expiry_mode: Literal["daily", "next_day", "weekly"] = "daily"):
    """Live XAUT options chain for the Terminal Gold toggle (no DuckDB / backtesting files needed)."""
    return await market_route.get_options_preview(account, symbol="XAUT", expiry_mode=expiry_mode)


@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "service": "algo-trading"}
