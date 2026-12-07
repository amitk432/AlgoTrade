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
    assert len(ops) >= 50
    assert ("GET", "/health") in ops
    assert ("POST", "/api/backtests/btc-atm-straddle/summary") in ops
    assert ("POST", "/api/gold/backtest") in ops
    assert ("POST", "/api/algos/emergency-stop") in ops
    assert ("GET", "/api/portfolio/overview") in ops
