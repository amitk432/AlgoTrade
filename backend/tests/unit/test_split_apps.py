"""Deployment contract for both production surfaces."""
from pathlib import Path
from runpy import run_path

from app.services.nvidia_nim import MODULE_SPECS, _compact_context


def paths(name):
    main = Path(__file__).resolve().parents[3] / "apps" / name / "backend_main.py"
    return set(run_path(str(main))["app"].openapi()["paths"])


def test_production_routes_are_disjoint_except_shared_features():
    algo = paths("algo-trading")
    hp = paths("backtesting")
    assert {"/api/ai/advise", "/api/profile", "/api/dashboard/ticker", "/api/algos/options-preview"} <= algo & hp
    assert {"/api/mt5/connections", "/api/mt5/algos", "/api/mt5/agent/report",
            "/api/delta-neutral", "/api/profile/trading-mode", "/api/algos"} <= algo - hp
    assert {"/api/ai/strategies", "/api/backtests/mt5/status", "/api/delta-neutral/backtest",
            "/api/delta-neutral/historical", "/api/gold/backtest"} <= hp - algo
    assert not any(p.startswith(("/api/mt5/", "/api/portfolio", "/api/profile/delta-key",
                                 "/api/settings", "/api/algos/")) for p in hp - {"/api/algos/options-preview"})
    assert not any("backtest" in p or "snapshot" in p and "/mt5/" in p for p in algo)


def test_ai_context_drops_private_fields():
    assert {"settings", "health", "risk", "terminal", "mt5_algo", "mt5_replay", "gold_futures", "delta_neutral"} <= MODULE_SPECS.keys()
    assert _compact_context({"items": [{"api_key": "test", "password": "test", "lots": 2}]}) == {"items": [{"lots": 2}]}


def test_research_never_authorizes_orders(monkeypatch):
    import asyncio

    import pytest

    from app.core.config import settings
    from app.integrations.delta_exchange.client import DeltaClient, TradingBlocked

    async def live():
        return "live"

    monkeypatch.setattr(settings, "app_mode", "backtesting")
    with pytest.raises(TradingBlocked):
        asyncio.run(DeltaClient("fake", "fake", permission=live)._authorize("place_order", reduce_only=True))


def test_replay_strategy_indices_are_validated(monkeypatch):
    import asyncio

    from app.routes import ai_route

    async def rank(**kwargs):
        return "mock", {}, '{"ideas":[{"index":1,"why":"test"},{"index":-1,"why":"bad"},{"index":1,"why":"repeat"}]}', None

    monkeypatch.setattr(ai_route, "resolve_user_nim_credentials", lambda _: ("test", "test"))
    monkeypatch.setattr(ai_route, "call_nim_with_fallback", rank)
    payload = ai_route.ReplayIdeas(market="Gold", candidates=["one", "two"], context={})
    assert asyncio.run(ai_route.strategies(payload, None)) == [{"index": 1, "why": "test"}]
