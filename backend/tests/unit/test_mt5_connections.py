import asyncio
import importlib.util
import time
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import settings
from app.core.security import account
from app.db.dependencies import database
from app.main import app
from app.models.mt5_models import (
    Mt5Algo,
    Mt5AlgoEvent,
    Mt5Connection,
    Mt5Intent,
    Mt5MarketBar,
)
from app.models.user_models import User


def qa_sample(*parts: str) -> str:
    return "-".join(parts)


def create_input(broker="XM", server="XM-Example", username="12345678"):
    return {
        "broker": broker,
        "server": server,
        "username": username,
        "password": qa_sample("sample", "input", "value"),
        "symbols": ["MOCK.suffix"],
        "timeframe": "M15",
        "history_days": 1,
    }


def report_input(job):
    start = job["start"]
    end = start + 1800
    return {
        "symbol": "MOCK.suffix",
        "timeframe": "M15",
        "start": start,
        "end": end,
        "spec": {
            "symbol": "MOCK.suffix",
            "calc_mode": "CFDLEVERAGE",
            "chart_mode": 0,
            "profit_currency": "USD",
            "margin_currency": "USD",
            "point": 0.01,
            "tick_size": 0.01,
            "contract_size": 100,
            "volume_min": 0.01,
            "volume_max": 10,
            "volume_step": 0.01,
            "digits": 2,
            "captured_at": "2026-12-18T00:00:00Z",
        },
        "quote": {"time_msc": int(time.time() * 1000), "bid": 100, "ask": 100.02},
        "bars": [
            {
                "time": stamp,
                "open": 100,
                "high": 101,
                "low": 99,
                "close": 100.5,
                "tick_volume": 10,
                "spread": 2,
                "real_volume": 0,
            }
            for stamp in (start, start + 900)
        ],
    }


@pytest.fixture
def isolated(tmp_path, monkeypatch):
    pytest.importorskip("aiosqlite")
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'connections.db'}")
    sessions = async_sessionmaker(engine, expire_on_commit=False)

    async def setup():
        async with engine.begin() as connection:
            for table in (
                User.__table__,
                Mt5Connection.__table__,
                Mt5MarketBar.__table__,
                Mt5Algo.__table__,
                Mt5Intent.__table__,
                Mt5AlgoEvent.__table__,
            ):
                await connection.run_sync(table.create)

    asyncio.run(setup())

    async def isolated_db():
        async with sessions.begin() as session:
            yield session

    identity = [None]
    app.dependency_overrides[database] = isolated_db
    app.dependency_overrides[account] = lambda: identity[0]
    monkeypatch.setattr(settings, "mt5_enabled", True)
    monkeypatch.setattr(settings, "mt5_connections_enabled", True)
    monkeypatch.setattr(settings, "mt5_data_dir", tmp_path / "offline")
    monkeypatch.setattr(settings, "mt5_live_data_dir", tmp_path / "live")
    try:
        yield TestClient(app), identity, sessions
    finally:
        app.dependency_overrides.clear()
        asyncio.run(engine.dispose())


def test_login_without_jobs_and_separate_market_preferences(isolated):
    client, identity, _ = isolated
    credentials = create_input()
    prefs = {k: credentials.pop(k) for k in ("symbols", "timeframe", "history_days")}
    result = client.post("/api/mt5/connections", json=credentials)
    assert result.status_code == 201 and result.json()["symbols"] == []
    ident = result.json()["id"]
    base = f"/api/mt5/connections/{ident}"
    token = client.post(base + "/pair").json()["token"]
    headers = {"Authorization": "Bearer " + token}
    agent = "/api/mt5/agent/connection"
    assert client.get(agent, headers=headers).json()["jobs"] == []
    assert client.post("/api/mt5/agent/connected", headers=headers).is_success
    assert client.get("/api/mt5/connections").json()[0]["status"] == "connected"
    url = base + "/market-data"
    identity[0] = SimpleNamespace(id=5)
    assert client.put(url, json=prefs).status_code == 404
    identity[0] = None
    for invalid in ({"symbols": []}, {"symbols": ["X", "X"]}, {"history_days": 91},
                    {"password": "invalid"}, {"timeframe": "M2"}):
        assert client.put(url, json=prefs | invalid).status_code == 422
    assert client.put(url, json=prefs).status_code == 200
    job = client.get(agent, headers=headers).json()["jobs"][0]
    assert job["symbol"] == "MOCK.suffix"
    report = report_input(job)
    assert client.post("/api/mt5/agent/report", json=report, headers=headers).status_code == 200
    assert client.put(url, json=prefs | {"timeframe": "H1"}).status_code == 200
    assert client.get(base + "/coverage").json() == []
    assert client.put(url, json=prefs).status_code == 200
    assert client.get(base + "/coverage").json()[0]["count"] == 2
    assert client.post("/api/mt5/algos", json=algo_input(ident)).is_success
    assert client.put(url, json=prefs | {"symbols": ["OTHER"]}).status_code == 409
    assert client.put(url, json=prefs | {"timeframe": "H1"}).status_code == 409
    assert client.put(url, json=prefs | {"symbols": ["MOCK.suffix", "OTHER"]}).is_success
    assert client.post(base + "/disconnect").is_success
    assert client.put(url, json=prefs).status_code == 409


def test_private_multi_broker_connection_and_ingestion(isolated):
    client, identity, sessions = isolated
    first = client.post("/api/mt5/connections", json=create_input())
    assert first.status_code == 201, first.text
    second = client.post(
        "/api/mt5/connections",
        json=create_input("Exness", "Exness-Example", "87654321"),
    )
    assert second.status_code == 201
    assert len(client.get("/api/mt5/connections").json()) == 2
    assert qa_sample("sample", "input", "value") not in first.text and "12345678" not in first.text
    ident = first.json()["id"]
    token = client.post(f"/api/mt5/connections/{ident}/pair").json()["token"]
    headers = {"Authorization": "Bearer " + token}
    assert (
        client.get(
            "/api/mt5/agent/connection", headers={"Authorization": "Bearer test-token"}
        ).status_code
        == 401
    )
    config = client.get("/api/mt5/agent/connection", headers=headers)
    assert config.status_code == 200
    assert config.headers["cache-control"] == "no-store"
    assert config.json()["login"] == 12345678

    async def check_cipher():
        async with sessions() as db:
            row = await db.scalar(
                select(Mt5Connection).where(Mt5Connection.id == ident)
            )
            assert qa_sample("sample", "input") not in row.credentials_encrypted
            assert token != row.token_hash

    asyncio.run(check_cipher())
    payload = report_input(config.json()["jobs"][0])
    for _ in range(2):
        submitted = client.post("/api/mt5/agent/report", json=payload, headers=headers)
        assert submitted.status_code == 200, submitted.text
    coverage = client.get(f"/api/mt5/connections/{ident}/coverage").json()
    assert coverage[0]["count"] == 2
    saved = client.post(f"/api/mt5/connections/{ident}/snapshot?symbol=MOCK.suffix")
    assert saved.status_code == 201, saved.text
    assert saved.json()["rows"] == 2
    dataset_id = saved.json()["dataset_id"]
    assert (
        client.get(f"/api/backtests/mt5/datasets/{dataset_id}/coverage").status_code
        == 200
    )
    identity[0] = SimpleNamespace(id=5)
    assert client.get("/api/mt5/connections").json() == []
    assert client.post(f"/api/mt5/connections/{ident}/pair").status_code == 404
    assert client.get(f"/api/mt5/connections/{ident}/coverage").status_code == 404
    assert (
        client.get(f"/api/backtests/mt5/datasets/{dataset_id}/coverage").status_code
        == 404
    )
    identity[0] = None
    assert client.post(f"/api/mt5/connections/{ident}/disconnect").status_code == 200
    assert client.get("/api/mt5/agent/connection", headers=headers).status_code == 401
    assert client.get(f"/api/mt5/connections/{ident}/coverage").json()[0]["count"] == 2


def test_invalid_credentials_and_market_report(isolated):
    client, _, _ = isolated
    invalid = create_input(username="abc-secret")
    invalid["password"] = {"sensitive": "no"}
    result = client.post("/api/mt5/connections", json=invalid)
    assert (
        result.status_code == 422
        and "abc-secret" not in result.text
        and "sensitive" not in result.text
    )
    created = client.post("/api/mt5/connections", json=create_input()).json()
    token = client.post(f"/api/mt5/connections/{created['id']}/pair").json()["token"]
    headers = {"Authorization": "Bearer " + token}
    config = client.get("/api/mt5/agent/connection", headers=headers).json()
    payload = report_input(config["jobs"][0])
    payload["bars"][0]["high"] = 98
    assert (
        client.post("/api/mt5/agent/report", json=payload, headers=headers).status_code
        == 422
    )
    payload = report_input(config["jobs"][0])
    payload["bars"][1]["time"] = payload["end"]
    assert (
        client.post("/api/mt5/agent/report", json=payload, headers=headers).status_code
        == 422
    )
    rotated = client.post(f"/api/mt5/connections/{created['id']}/pair").json()["token"]
    assert (
        rotated != token
        and client.get("/api/mt5/agent/connection", headers=headers).status_code == 401
    )


def test_native_live_sync_mock():
    source = Path(__file__).resolve().parents[3] / "tools/mt5_agent/live_sync.py"
    if not source.exists():
        pytest.skip("Windows agent not copied into backend image")
    spec = importlib.util.spec_from_file_location("mt5_live_agent", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    mt5 = Mock()
    mt5.initialize.return_value = True
    mt5.account_info.return_value = SimpleNamespace(login=123, server="Mock")
    mt5.terminal_info.return_value = SimpleNamespace(connected=True)
    mt5.SYMBOL_CALC_MODE_CFDLEVERAGE = 4
    mt5.SYMBOL_CALC_MODE_CFD = 2
    mt5.symbol_info.return_value = SimpleNamespace(
        name="MOCK",
        trade_calc_mode=4,
        chart_mode=0,
        currency_profit="USD",
        currency_margin="USD",
        point=0.01,
        trade_tick_size=0.01,
        trade_contract_size=100,
        volume_min=0.01,
        volume_max=10,
        volume_step=0.01,
        digits=2,
        volume_limit=0,
        currency_base="XAU",
    )
    mt5.symbol_info_tick.return_value = SimpleNamespace(
        bid=100, ask=100.02, time_msc=1735689600000
    )

    def bar(stamp):
        return {
            "time": stamp,
            "open": 100,
            "high": 101,
            "low": 99,
            "close": 100.5,
            "tick_volume": 10,
            "spread": 2,
            "real_volume": 0,
        }

    mt5.copy_rates_range.return_value = [
        bar(1735689600),
        bar(1735690500),
        bar(1735691400),
    ]
    client = Mock()
    client.request.side_effect = [
        {
            "login": 123,
            "password": qa_sample("mock", "cred"),
            "server": "Mock",
            "timeframe": "M15",
            "jobs": [{"symbol": "MOCK", "start": 1735689600, "end": 1735691400}],
        },
        {},
    ]
    assert module.synchronize(mt5, client)
    assert len(client.request.call_args.args[1]["bars"]) == 2
    mt5.shutdown.assert_called_once()
    client.request.side_effect = [
        {"login": 123, "password": qa_sample("mock", "cred"), "server": "Mock", "jobs": []},
        {},
    ]
    assert module.synchronize(mt5, client)
    client.request.assert_called_with("/connected", {})
    mt5.order_send.assert_not_called()


def algo_input(connection_id, mode="paper"):
    return {
        "connection_id": connection_id,
        "name": "QA EMA",
        "symbol": "MOCK.suffix",
        "mode": mode,
        "fast": 2,
        "slow": 3,
        "direction": "both",
        "lots": "0.1",
        "stop_points": 50,
        "target_points": 50,
        "max_spread_points": "10",
        "max_slippage_points": 1,
        "max_loss_usd": "20",
        "max_margin_usd": "200",
        "paper_balance": "1000",
        "paper_leverage": "10",
        "paper_margin_rate": "1",
        "commission_per_lot": "2",
    }


def test_paper_signal_and_live_claim_lifecycle(isolated, monkeypatch):
    client, identity, _ = isolated
    created = client.post("/api/mt5/connections", json=create_input()).json()
    ident = created["id"]
    token = client.post(f"/api/mt5/connections/{ident}/pair").json()["token"]
    headers = {"Authorization": "Bearer " + token}
    config = client.get("/api/mt5/agent/connection", headers=headers).json()
    end = int(time.time()) // 900 * 900
    payload = report_input(config["jobs"][0])
    payload["end"] = end - 900

    def bar(stamp, price):
        return {
            "time": stamp,
            "open": price,
            "high": price + 1,
            "low": price - 1,
            "close": price,
            "tick_volume": 10,
            "spread": 2,
            "real_volume": 0,
        }

    payload["bars"] = [
        bar(end - (6 - i) * 900, price)
        for i, price in enumerate([104, 103, 102, 101, 100])
    ]
    assert (
        client.post("/api/mt5/agent/report", json=payload, headers=headers).status_code
        == 200
    )
    paper = client.post("/api/mt5/algos", json=algo_input(ident)).json()
    live = client.post("/api/mt5/algos", json=algo_input(ident, "live")).json()
    assert (
        client.post(
            f"/api/mt5/algos/{live['id']}/activate",
            json={"confirmation": "ENABLE MT5 LIVE"},
        ).status_code
        == 503
    )
    monkeypatch.setattr(settings, "mt5_live_execution_enabled", True)
    assert (
        client.post(
            f"/api/mt5/agent/algos/{live['id']}/reconcile",
            json={"state": "flat"},
            headers=headers,
        ).status_code
        == 200
    )
    assert (
        client.post(f"/api/mt5/algos/{live['id']}/activate", json={}).status_code == 422
    )
    assert (
        client.post(
            f"/api/mt5/algos/{live['id']}/activate",
            json={"confirmation": "ENABLE MT5 LIVE"},
        ).status_code
        == 200
    )
    assert (
        client.post(f"/api/mt5/algos/{paper['id']}/activate", json={}).status_code
        == 200
    )
    payload.update(
        start=end - 2700,
        end=end,
        bars=[bar(end - 900, 110)],
        quote={"time_msc": int(time.time() * 1000), "bid": 100, "ask": 100.02},
    )
    assert (
        client.post("/api/mt5/agent/report", json=payload, headers=headers).status_code
        == 200
    )
    algos = {a["id"]: a for a in client.get("/api/mt5/algos").json()}
    assert algos[paper["id"]]["position"]["side"] == "long"
    assert algos[paper["id"]]["position"]["entry"] == "100.03"
    reconcile = client.post(
        f"/api/mt5/agent/algos/{live['id']}/reconcile",
        json={"state": "flat"},
        headers=headers,
    ).json()
    intent = reconcile["intent_id"]
    assert intent
    claimed = client.post(
        f"/api/mt5/agent/intents/{intent}/claim", headers=headers
    ).json()
    assert claimed["action"] == "open_long"
    assert (
        client.post(
            f"/api/mt5/agent/intents/{intent}/claim", headers=headers
        ).status_code
        == 409
    )
    result = {
        "receipt": claimed["receipt"],
        "status": "ambiguous",
        "reason": "broker_uncertain",
    }
    assert (
        client.post(
            f"/api/mt5/agent/intents/{intent}/result", json=result, headers=headers
        ).status_code
        == 200
    )
    assert (
        next(a for a in client.get("/api/mt5/algos").json() if a["id"] == live["id"])[
            "active"
        ]
        is False
    )
    # Simulated target executes at the observed bid, with adverse slippage and two commission sides.
    payload.update(
        start=None,
        end=None,
        bars=[],
        quote={"time_msc": int(time.time() * 1000) + 1, "bid": 101, "ask": 101.02},
    )
    assert (
        client.post("/api/mt5/agent/report", json=payload, headers=headers).status_code
        == 200
    )
    events = client.get(f"/api/mt5/algos/{paper['id']}/events").json()
    assert Decimal(
        next(e for e in events if e["kind"] == "paper_close")["payload"]["net"]
    ) == Decimal("9.20")
    identity[0] = SimpleNamespace(id=44)
    assert client.get("/api/mt5/algos").json() == []
    assert client.post(f"/api/mt5/algos/{paper['id']}/pause").status_code == 404


def test_native_live_execution_enforces_preflight_and_does_not_retry():
    source = Path(__file__).resolve().parents[3] / "tools/mt5_agent/live_execution.py"
    if not source.exists():
        pytest.skip("Windows executor not copied into backend image")
    spec = importlib.util.spec_from_file_location("mt5_live_execution", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    mt5 = Mock()
    mt5.account_info.return_value = SimpleNamespace(
        login=123,
        server="Mock",
        currency="USD",
        margin_mode=2,
        trade_allowed=True,
        trade_expert=True,
        margin_free=1000,
    )
    mt5.terminal_info.return_value = SimpleNamespace(connected=True, trade_allowed=True)
    mt5.positions_get.return_value = ()
    mt5.orders_get.return_value = ()
    mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING = 2
    mt5.SYMBOL_TRADE_EXECUTION_MARKET = 2
    mt5.SYMBOL_TRADE_EXECUTION_REQUEST = 0
    mt5.SYMBOL_TRADE_EXECUTION_INSTANT = 1
    mt5.SYMBOL_FILLING_FOK = 1
    mt5.SYMBOL_TRADE_MODE_FULL = 4
    mt5.TRADE_ACTION_DEAL = 1
    mt5.ORDER_TYPE_BUY = 0
    mt5.ORDER_TYPE_SELL = 1
    mt5.ORDER_TIME_GTC = 0
    mt5.ORDER_FILLING_FOK = 0
    mt5.TRADE_RETCODE_DONE = 10009
    mt5.symbol_info.return_value = SimpleNamespace(
        name="MOCK",
        point=0.01,
        trade_tick_size=0.01,
        trade_exemode=2,
        filling_mode=1,
        trade_mode=4,
        volume_min=0.01,
        volume_max=10,
        volume_step=0.01,
        volume_limit=0,
        trade_stops_level=5,
    )
    mt5.symbol_info_tick.return_value = SimpleNamespace(
        bid=100, ask=100.02, time_msc=int(time.time() * 1000)
    )
    mt5.order_calc_profit.return_value = -5.2
    mt5.order_calc_margin.return_value = 100
    mt5.order_check.return_value = SimpleNamespace(retcode=0)
    mt5.order_send.return_value = SimpleNamespace(
        retcode=10009, order=12345, deal=321, price=100.03, volume=0.1
    )
    config = algo_input("fixture", "live")
    claim = {
        "id": "unique-qa-intent",
        "symbol": "MOCK",
        "magic": 123,
        "action": "open_long",
        "config": config,
        "expires_at": int(time.time()) + 30,
        "expected_position": None,
    }
    assert (
        module.execute_claim(mt5, claim, expected_login=999, expected_server="Mock")[
            "status"
        ]
        == "rejected"
    )
    mt5.order_send.assert_not_called()
    mt5.order_calc_profit.return_value = -500
    assert (
        module.execute_claim(mt5, claim, expected_login=123, expected_server="Mock")[
            "reason"
        ]
        == "risk_limit"
    )
    mt5.order_send.assert_not_called()
    mt5.order_calc_profit.return_value = -5.2
    result = module.execute_claim(
        mt5, claim, expected_login=123, expected_server="Mock"
    )
    assert result["status"] == "done"
    request = mt5.order_send.call_args.args[0]
    assert request["sl"] == 99.52 and request["tp"] == 100.52
    assert request["type_filling"] == mt5.ORDER_FILLING_FOK
    mt5.order_send.assert_called_once()
    mt5.order_send.reset_mock()
    mt5.order_send.return_value = None
    assert (
        module.execute_claim(mt5, claim, expected_login=123, expected_server="Mock")[
            "status"
        ]
        == "ambiguous"
    )
    mt5.order_send.assert_called_once()
    mt5.order_send.reset_mock()
    mt5.positions_get.return_value = (SimpleNamespace(symbol="MOCK", magic=999),)
    assert (
        module.execute_claim(mt5, claim, expected_login=123, expected_server="Mock")[
            "reason"
        ]
        == "position_conflict"
    )
    mt5.order_send.assert_not_called()
