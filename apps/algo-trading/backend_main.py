"""Lean Algo Trading FastAPI entrypoint (Oracle / OCI deployment).

Mounts ONLY:
- Auth
- Terminal (Dashboard)
- Algos (BTC & Gold/XAUT live/paper straddles + live Gold options chain)
- Portfolio (Overview, Active Positions, History)
- Risk (uses Portfolio + Settings endpoints)
- System (Settings & Health)
- AI (NVIDIA NIM)
"""

from fastapi import Depends, FastAPI, Query

from app.core.logging import configure_logging
from app.core.security import authorize, authorize_workspace
from app.routes import (
    ai_route,
    algo_route,
    auth_route,
    dashboard_route,
    portfolio_route,
    profile_route,
    settings_route,
)

configure_logging()
app = FastAPI(title="Delta Research — Algo Trading Engine")

app.include_router(ai_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(algo_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(dashboard_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(portfolio_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(profile_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(settings_route.router, prefix="/api", dependencies=[Depends(authorize)])
app.include_router(auth_route.router, prefix="/api")


@app.get("/api/gold/options/chain", dependencies=[Depends(authorize_workspace)])
async def gold_options_chain(expiry_mode: str = Query(default="daily")):
    """Live XAUT options chain for the Terminal Gold toggle (no DuckDB / backtesting files needed)."""
    return await algo_route.get_options_preview(symbol="XAUT", expiry_mode=expiry_mode)


@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok", "service": "algo-trading"}
