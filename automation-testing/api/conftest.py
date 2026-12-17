from __future__ import annotations

import asyncio
import os
import socket
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from starlette.routing import compile_path

ROOT = Path(__file__).resolve().parents[2]
for path in (ROOT / "backend", ROOT / "automation-testing/shared/financial-oracles"):
    sys.path.insert(0, str(path))

# Settings and engine are constructed during import. Never inherit a database or
# a real credential from the caller, even during collection.
_sandbox = TemporaryDirectory(prefix="delta-qa-")
_sandbox_path = Path(_sandbox.name)
os.environ.update(
    DATABASE_URL=f"sqlite+aiosqlite:///{_sandbox_path / 'test.db'}",
    DIRECT_URL="",
    API_TOKEN="qa-synthetic-operator",
    AUTH_SECRET="qa-synthetic-local-signing-key-only",
    DELTA_API_KEY="",
    DELTA_API_SECRET="",
    DELTA_CREDENTIALS_PATH=str(_sandbox_path / "delta"),
    NVIDIA_NIM_API_KEY="",
    NVIDIA_NIM_CREDENTIALS_PATH=str(_sandbox_path / "nim"),
    NEXT_PUBLIC_SUPABASE_URL="",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="",
    SUPABASE_SECRET_KEY="",
    GOOGLE_CLIENT_ID="",
    GOOGLE_CLIENT_SECRET="",
    SMTP_HOST="",
    SMTP_FALLBACK_HOST="",
    REDIS_URL="redis://127.0.0.1:1/0",
    OPERATOR_TRADING_MODE="disconnected",
    BACKTEST_EXPORT_DIR=str(_sandbox_path / "exports"),
)

from app.core.config import settings  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.database import engine  # noqa: E402
from app.main import app  # noqa: E402
from clients.delta_api_client import DeltaApiClient  # noqa: E402

HTTP_OPERATIONS = [
    (method, template, compile_path(template)[0])
    for template, operations in sorted(app.openapi()["paths"].items(), key=lambda item: item[0].count("{"))
    for method in operations
]


@pytest.fixture(scope="session", autouse=True)
def isolated_services():
    """Require explicit in-process fakes for network-dependent API scenarios."""
    attempts = []

    def blocked(_socket, address):
        attempts.append("outbound socket")
        raise PermissionError("Unexpected network access in in-process API tests")

    @event.listens_for(engine.sync_engine, "connect")
    def enable_foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")

    async def prepare():
        assert engine.dialect.name == "sqlite"
        assert Path(engine.url.database).resolve().parent == _sandbox_path.resolve()
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(socket.socket, "connect", blocked)
        patch.setattr(socket.socket, "connect_ex", blocked)
        asyncio.run(prepare())
        try:
            yield attempts
        finally:
            asyncio.run(engine.dispose())


@pytest.fixture(autouse=True)
def no_unexpected_network(isolated_services):
    previous = len(isolated_services)
    yield
    assert len(isolated_services) == previous, "A test attempted unexpected outbound network access"


@pytest.fixture
def raw_client(request):
    class ObservedClient(TestClient):
        def request(self, method, url, *args, **kwargs):
            response = super().request(method, url, *args, **kwargs)
            # Starlette can keep included routers as shims. Match against the
            # generated paths while omitting public docs and unrelated sockets.
            for verb, template, regex in HTTP_OPERATIONS:
                if method.lower() == verb and regex.fullmatch(response.request.url.path):
                    request.node.user_properties.append(
                        ("http_operation", f"{method.upper()} {template} {response.status_code}")
                    )
                    break
            return response

    with ObservedClient(app) as client:
        yield client


@pytest.fixture
def operator_client(raw_client) -> DeltaApiClient:
    return DeltaApiClient(raw_client, token=settings.api_token.get_secret_value())


def pytest_collection_modifyitems(items):
    for item in items:
        case = item.get_closest_marker("case")
        if case:
            for key, value in zip(("case_id", "requirement", "priority"), case.args, strict=True):
                item.user_properties.append((key, value))
        tags = sorted({mark.name for mark in item.iter_markers()} - {"case", "parametrize"})
        item.user_properties.append(("suites", ",".join(tags)))
