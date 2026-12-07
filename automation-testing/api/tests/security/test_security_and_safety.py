import pytest


@pytest.mark.security
def test_security_protected_endpoints_reject_missing_or_bad_token(raw_client):
    for method, path in [
        ("GET", "/api/algos"),
        ("GET", "/api/gold/options/chain"),
        ("GET", "/api/portfolio/overview"),
        ("POST", "/api/algos/emergency-stop"),
    ]:
        r1 = raw_client.request(method, path)
        r2 = raw_client.request(method, path, headers={"Authorization": "Bearer invalid-token-xyz"})
        assert r1.status_code in (401, 403)
        assert r2.status_code in (401, 403)


@pytest.mark.security
def test_security_sqli_and_xss_payload_rejected_or_escaped(operator_client):
    resp = operator_client.create_algo({
        "name": "<script>alert(1)</script> OR 1=1;--",
        "execution_mode": "paper",
        "entry_time_ist": "'; DROP TABLE users;--",
    })
    assert resp.status_code == 422


@pytest.mark.security
def test_security_profile_masks_credentials(operator_client):
    resp = operator_client.profile()
    assert resp.status_code == 200
    body = resp.text
    assert "delta_api_secret" not in body
    assert "nvidia_api_key" not in body
