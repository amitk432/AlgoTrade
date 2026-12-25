from fastapi import Depends, FastAPI

from app.core.logging import configure_logging
from app.core.observability import install
from app.core.security import authorize, authorize_workspace
from app.routes import (
    ai_route,
    algo_route,
    auth_route,
    backtest_route,
    dashboard_route,
    delta_neutral_route,
    gold_route,
    market_route,
    mt5_algo_route,
    mt5_connection_route,
    mt5_route,
    portfolio_route,
    profile_route,
    settings_route,
)
from app.services.email_notifications import flush_emails_on_shutdown

configure_logging()
app = FastAPI(title="Delta Research Terminal — BTC Options Platform", lifespan=flush_emails_on_shutdown)
install(app)
app.include_router(
    ai_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    algo_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    dashboard_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    gold_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    backtest_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    portfolio_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    profile_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(
    settings_route.router, prefix="/api", dependencies=[Depends(authorize)]
)
app.include_router(delta_neutral_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(ai_route.research, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(market_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)])
app.include_router(auth_route.router, prefix="/api")
app.include_router(
    mt5_route.router, prefix="/api", dependencies=[Depends(authorize_workspace)]
)
app.include_router(mt5_connection_route.router, prefix="/api")
app.include_router(mt5_connection_route.snapshot_router, prefix="/api")
app.include_router(mt5_connection_route.agent_router, prefix="/api")
app.include_router(mt5_algo_route.router, prefix="/api")
app.include_router(mt5_algo_route.agent_router, prefix="/api")


@app.get("/health")
@app.get("/api/health")
def health():
    return {"status": "ok"}
