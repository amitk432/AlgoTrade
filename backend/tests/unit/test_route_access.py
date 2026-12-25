"""Every route must refuse an anonymous caller unless it is listed here on purpose."""

import re

import pytest
from fastapi.testclient import TestClient

from app.core.circuit_breaker import CircuitBreaker
from app.main import app

PUBLIC = {
    ("GET", "/health"), ("GET", "/api/health"),
    ("GET", "/api/auth/providers"), ("GET", "/api/auth/google/url"),
    *(("POST", f"/api/auth/{name}") for name in (
        "signup", "verify-email", "resend-otp", "login", "forgot-password", "reset-password",
        "google/callback", "supabase/callback", "supabase/pkce")),
}
ROUTES = sorted(
    (method.upper(), path)
    for path, methods in app.openapi()["paths"].items()
    for method in methods
    if (method.upper(), path) not in PUBLIC
)


def test_the_inventory_is_complete():
    assert len(ROUTES) > 80 and ("POST", "/api/portfolio/orders") in ROUTES


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_anonymous_callers_are_refused(method, path):
    url = re.sub(r"\{[^}]+\}", "1", path)
    assert TestClient(app).request(method, url).status_code in (401, 403), f"{method} {path} is open"


def test_breaker_opens_allows_one_trial_and_recovers(monkeypatch):
    now = [100.0]
    monkeypatch.setattr("app.core.circuit_breaker.monotonic", lambda: now[0])
    breaker = CircuitBreaker(threshold=2, cooldown=60)
    breaker.failure()
    assert breaker.allow()
    breaker.failure()
    assert not breaker.allow()
    now[0] += 61
    assert breaker.allow() and not breaker.allow()  # one trial, everyone else waits
    breaker.success()
    assert breaker.allow() and breaker.allow()
