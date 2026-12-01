import pytest


@pytest.mark.contract
def test_openapi_operations_discovered_and_documented(operator_client):
    resp = operator_client.openapi()
    assert resp.status_code == 200
    spec = resp.json()
    ops = []
    for path, methods in spec["paths"].items():
        for method in methods:
            if method in ("get", "post", "put", "patch", "delete"):
                ops.append((method.upper(), path))
    assert len(ops) >= 70
    assert ("GET", "/health") in ops
    assert ("POST", "/api/backtests/option-buying") in ops
    assert ("POST", "/api/backtests/monte-carlo") in ops
    assert ("POST", "/api/backtests/walk-forward") in ops
    assert ("POST", "/api/algos/emergency-stop") in ops
    assert ("GET", "/api/journal") in ops
