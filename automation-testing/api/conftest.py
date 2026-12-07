from __future__ import annotations

import os
import sys
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
SHARED_DIR = REPO_ROOT / "automation-testing" / "shared"

for p in (str(BACKEND_DIR), str(SHARED_DIR), str(SHARED_DIR / "financial-oracles"), str(Path(__file__).resolve().parent)):
    if p not in sys.path:
        sys.path.insert(0, p)

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:////tmp/delta_automation_api.db")
os.environ.setdefault("API_TOKEN", "test-operator-token")
os.environ.setdefault("AUTH_SECRET", "automation-test-secret-key-32bytes!!")
os.environ.setdefault("BACKTEST_DATA_SOURCE", "auto")
os.environ.setdefault("BLOCK_LIVE_EXCHANGE", "true")

from app.core.config import settings  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.database import engine  # noqa: E402
from app.main import app  # noqa: E402
from clients.delta_api_client import DeltaApiClient  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _block_real_exchange_writes():
    """Fail-closed safety guard: prevent any outbound live Delta Exchange write calls."""
    with patch(
        "app.integrations.delta_exchange.client.DeltaClient.place_order",
        side_effect=AssertionError("BLOCKED: Real Delta Exchange place_order called during automation!"),
    ), patch(
        "app.integrations.delta_exchange.client.DeltaClient.cancel_order",
        side_effect=AssertionError("BLOCKED: Real Delta Exchange cancel_order called during automation!"),
    ):
        yield


@pytest.fixture(scope="session", autouse=True)
def _init_isolated_db():
    import asyncio

    # Ensure all models are imported before create_all
    import app.models.algo_models  # noqa: F401
    import app.models.backtest_models  # noqa: F401
    import app.models.portfolio_models  # noqa: F401
    import app.models.strategy_models  # noqa: F401
    import app.models.user_models  # noqa: F401

    async def _setup():
        async with engine.begin() as conn:
            if conn.dialect.name == "postgresql":
                # Drop and recreate public schema so legacy/removed tables from prior
                # migrations (e.g. trading_journal_entries) don't block DROP TABLE users.
                await conn.exec_driver_sql("DROP SCHEMA IF EXISTS public CASCADE")
                await conn.exec_driver_sql("CREATE SCHEMA public")
            else:
                await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)

    asyncio.run(_setup())
    yield


@pytest.fixture()
def raw_client() -> TestClient:
    return TestClient(app)


@pytest.fixture()
def operator_client(raw_client: TestClient) -> DeltaApiClient:
    return DeltaApiClient(raw_client, token=settings.api_token.get_secret_value())
