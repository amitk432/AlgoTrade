from typing import Literal

import pytest
from pydantic import BaseModel, ConfigDict, StrictBool

pytestmark = [pytest.mark.contract, pytest.mark.positive]


class HealthResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["ok"]


class WorkspaceUser(BaseModel):
    trading_mode: Literal["disconnected", "read_only", "close_only", "live"]
    delta_configured: StrictBool


class SessionResponse(BaseModel):
    role: Literal["operator", "user"]
    is_operator: StrictBool
    user: WorkspaceUser
    execution: Literal["disconnected", "read_only", "close_only", "live"]


@pytest.mark.case("TC-CONTRACT-HEALTH-001", "BR-QA-DEPLOY", "P1")
@pytest.mark.parametrize("path", ["/health", "/api/health"])
def test_public_health_response_contract(raw_client, path):
    response = raw_client.get(path)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
    HealthResponse.model_validate(response.json())


@pytest.mark.case("TC-CONTRACT-SESSION-001", "FR-1.1", "P0")
def test_operator_session_response_contract(operator_client):
    response = operator_client.session()
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/json")
    session = SessionResponse.model_validate(response.json())
    assert session.role == "operator"
    assert session.is_operator
    assert session.execution == session.user.trading_mode
