from decimal import Decimal
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.mt5_research.catalog import get_dataset, publish, read_bars
from app.mt5_research.engine import RunConfig, simulate
from scripts.mt5_import import fixture


@pytest.fixture
def snapshot(tmp_path):
    source, root = tmp_path / "export", tmp_path / "catalog"
    fixture(source)
    manifest = publish(source, root, 7)
    return source, root, manifest


def config(manifest, **overrides):
    values = {
        "dataset_id": manifest["dataset_id"],
        "start": manifest["start"],
        "end": manifest["end"],
        "strategy": "hold",
        "balance": "1000",
        "lots": "0.10",
        "spread": "2",
        "slippage": "1",
        "commission": "2",
        "swap_long": "0",
        "swap_short": "0",
        "rollover_timezone": "UTC",
        "rollover_time": "00:00",
        "triple_day": 2,
        "leverage": "10",
        "margin_rate": "1",
    }
    return RunConfig(**(values | overrides))


def test_snapshot_atomic_private_and_idempotent(snapshot):
    source, root, manifest = snapshot
    assert publish(source, root, 7) == manifest
    with pytest.raises(ValueError):
        get_dataset(root, manifest["dataset_id"], 8)
    folder, pinned = get_dataset(root, manifest["dataset_id"], 7)
    rows = read_bars(folder, pinned, manifest["start"], manifest["end"], 100)
    assert len(rows) == 96
    assert simulate(rows, pinned, config(manifest)) == simulate(
        rows, pinned, config(manifest)
    )
    with pytest.raises(ValueError):
        read_bars(folder, pinned, manifest["start"], manifest["end"], 95)
    with (source / "bars.parquet").open("ab") as stream:
        stream.write(b"corruption")
    with pytest.raises(ValueError, match="hash mismatch"):
        publish(source, root, 7)


def test_decimal_finance_and_gap_stop(snapshot):
    _, _, manifest = snapshot
    start = manifest["start"]
    rows = [(start, 100, 100.5, 99.9, 100.2), (start + 900, 101, 101.2, 100.8, 101)]
    result = simulate(rows, manifest, config(manifest, end=start + 1800))
    trade = result["trades"][0]
    expected = (Decimal("100.99") - Decimal("100.03")) * Decimal(10) - Decimal("0.40")
    assert trade["net"] == float(expected)
    assert result["metrics"]["net_pnl"] == float(expected)
    rows[1] = (start + 900, 99, 99.2, 98.9, 99)
    result = simulate(rows, manifest, config(manifest, end=start + 1800, stop="53"))
    assert result["trades"][0]["exit"] == 98.99
    assert result["trades"][0]["reason"] == "stop"


def test_rollover_margin_and_strict_coverage(snapshot):
    _, _, manifest = snapshot
    start = manifest["start"]
    rows = [(start, 100, 100.5, 99.9, 100.2), (start + 900, 101, 101.2, 100.8, 101)]
    result = simulate(
        rows,
        manifest,
        config(
            manifest,
            end=start + 1800,
            rollover_time="00:15",
            swap_long="-1",
            triple_day=2,
        ),
    )
    assert result["trades"][0]["swap"] == -0.3
    assert result["metrics"]["net_pnl"] == 8.9
    result = simulate(rows, manifest, config(manifest, end=start + 1800, balance="100"))
    assert result["quality"]["rejected_entries"] == 1
    assert not result["trades"]
    with pytest.raises(ValueError, match="Incomplete"):
        simulate(rows, manifest, config(manifest, end=start + 2700))
    with pytest.raises(ValueError, match="Invalid volume"):
        simulate(rows, manifest, config(manifest, end=start + 1800, lots="0.015"))


def test_disabled_and_auth(monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "mt5_enabled", False)
    client = TestClient(app)
    assert client.get("/api/backtests/mt5/status").status_code == 401
    headers = {"Authorization": "Bearer test-token"}
    assert (
        client.get("/api/backtests/mt5/status", headers=headers).json()["enabled"]
        is False
    )
    assert client.get("/api/backtests/mt5/datasets", headers=headers).status_code == 503


def test_agent_source_has_no_mutation_calls():
    source = Path(__file__).resolve().parents[3] / "tools/mt5_agent/collect.py"
    if not source.exists():
        pytest.skip("Separate Windows collector not copied into backend-only image")
    assert "order_send" not in source.read_text()


def test_api_worker_saved_run_flow(tmp_path, monkeypatch):
    """Use real SQLAlchemy persistence, mocked Redis delivery, and actual replay task."""
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import Mock

    pytest.importorskip("aiosqlite")
    from sqlalchemy import event
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    from app.core.config import settings
    from app.core.security import account
    from app.db.dependencies import database
    from app.models.backtest_models import Backtest
    from app.models.user_models import User
    from app.routes import mt5_route
    from app.workers import mt5_tasks

    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'test.db'}")

    @event.listens_for(engine.sync_engine, "connect")
    def sqlite_octets(connection, _record):
        connection.create_function(
            "octet_length", 1, lambda value: len(value.encode()) if value else 0
        )

    async def setup():
        async with engine.begin() as connection:
            await connection.run_sync(User.__table__.create)
            await connection.run_sync(Backtest.__table__.create)

    asyncio.run(setup())
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    source, root = tmp_path / "fixture", tmp_path / "data"
    fixture(source)
    manifest = publish(source, root, None)
    monkeypatch.setattr(settings, "mt5_enabled", True)
    monkeypatch.setattr(settings, "mt5_data_dir", root)
    monkeypatch.setattr(mt5_tasks, "sessions", sessions)

    values, hashes = {}, {}
    redis = Mock()
    redis.__enter__ = Mock(return_value=redis)
    redis.__exit__ = Mock(return_value=False)

    def set_value(key, value, nx=False, **kwargs):
        if nx and key in values:
            return False
        values[key] = value
        return True

    def hset(key, field=None, value=None, mapping=None):
        hashes.setdefault(key, {}).update(mapping or {field: value})

    redis.set.side_effect = set_value
    redis.get.side_effect = values.get
    redis.hset.side_effect = hset
    redis.hgetall.side_effect = lambda key: dict(hashes.get(key, {}))
    redis.eval.side_effect = lambda _script, _count, key, value: (
        values.pop(key, None) if values.get(key) == value else None
    )
    monkeypatch.setattr(mt5_route.Redis, "from_url", lambda *args, **kwargs: redis)
    queued = Mock()
    monkeypatch.setattr(mt5_tasks.replay, "apply_async", queued)

    async def isolated_db():
        async with sessions.begin() as session:
            yield session

    identity = [None]
    app.dependency_overrides[database] = isolated_db
    app.dependency_overrides[account] = lambda: identity[0]
    try:
        client = TestClient(app)
        payload = config(manifest).model_dump(mode="json")
        headers = {"Idempotency-Key": "fixture-replay"}
        assert (
            client.get("/api/backtests/mt5/datasets").json()[0]["dataset_id"]
            == manifest["dataset_id"]
        )
        submitted = client.post("/api/backtests/mt5/run", json=payload, headers=headers)
        assert submitted.status_code == 202, submitted.text
        job_id = submitted.json()["job_id"]
        assert (
            client.post("/api/backtests/mt5/run", json=payload, headers=headers).json()[
                "job_id"
            ]
            == job_id
        )
        assert client.post("/api/backtests/mt5/run", json=payload).status_code == 429
        assert (
            client.get(f"/api/backtests/mt5/jobs/{job_id}").json()["state"] == "queued"
        )
        identity[0] = SimpleNamespace(id=123)
        assert client.get("/api/backtests/mt5/datasets").json() == []
        assert client.get(f"/api/backtests/mt5/jobs/{job_id}").status_code == 404
        identity[0] = None
        mt5_tasks.replay.apply(
            args=queued.call_args.kwargs["args"], task_id=job_id, throw=True
        )
        code = f"MT5-{job_id}"
        assert (
            client.get(f"/api/backtests/mt5/jobs/{job_id}").json()["state"]
            == "succeeded"
        )
        result = client.get(f"/api/backtests/mt5/runs/{code}").json()
        assert result["asset"] == "mt5"
        assert len(result["trades"]) == 1
        assert (
            client.get(f"/api/backtests/mt5/runs/{code}/trades?limit=1").json()["total"]
            == 1
        )
        assert (
            client.get(f"/api/backtests/mt5/runs/{code}/trades?limit=501").status_code
            == 422
        )
        with monkeypatch.context() as patch:
            patch.setattr(mt5_route.repo, "MAX_OPEN_RESULT_BYTES", 10)
            assert client.get(f"/api/backtests/mt5/runs/{code}").status_code == 413
        assert client.get("/api/backtests/mt5/runs").json()[0]["run_id"] == code
        assert client.get("/api/backtests/saved").json() == []
        assert client.get(f"/api/backtests/saved/{code}").status_code == 404
        identity[0] = SimpleNamespace(id=123)
        assert client.get(f"/api/backtests/mt5/runs/{code}").status_code == 404
        assert client.delete(f"/api/backtests/mt5/runs/{code}").status_code == 404
        identity[0] = None
        assert client.delete(f"/api/backtests/mt5/runs/{code}").status_code == 200
    finally:
        app.dependency_overrides.clear()
        asyncio.run(engine.dispose())


def test_agent_identity_and_shutdown(monkeypatch):
    import importlib.util
    from types import SimpleNamespace
    from unittest.mock import Mock

    source = Path(__file__).resolve().parents[3] / "tools/mt5_agent/collect.py"
    if not source.exists():
        pytest.skip("Windows collector excluded from backend image")
    spec = importlib.util.spec_from_file_location("mt5_collector", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    mock = Mock()
    mock.account_info.return_value = SimpleNamespace(login=123, server="expected")
    mock.terminal_info.return_value = SimpleNamespace(connected=True)
    monkeypatch.setenv("MT5_EXPECTED_LOGIN", "123")
    monkeypatch.setenv("MT5_EXPECTED_SERVER", "wrong")
    args = SimpleNamespace(terminal=None, command="doctor")
    with pytest.raises(ValueError, match="identity mismatch"):
        module.collect(mock, args)
    mock.shutdown.assert_called_once()
    monkeypatch.setenv("MT5_EXPECTED_SERVER", "expected")
    module.collect(mock, args)
    assert mock.shutdown.call_count == 2


def test_short_causal_fill_prior_spread(snapshot):
    _, _, manifest = snapshot
    start = manifest["start"]
    # rising warmup then downward cross, next-open short, one final forced close
    prices = [100, 101, 102, 103, 90, 100, 99]
    rows = [
        (
            start + i * 900,
            price,
            price + 0.1,
            price - 0.1,
            price,
            1,
            2 if i < 5 else 99,
            0,
        )
        for i, price in enumerate(prices)
    ]
    result = simulate(
        rows,
        manifest,
        config(
            manifest,
            end=start + len(rows) * 900,
            strategy="ema_cross",
            fast=2,
            slow=3,
            direction="short",
        ),
    )
    short = result["trades"][0]
    assert short["side"] == "short"
    assert short["opened"] == start + 5 * 900
    assert short["entry"] == 99.99
    assert short["exit"] == 99.03
    assert short["gross"] == 9.6
    assert short["net"] == 9.2


def test_mock_windows_export_filters_inclusive_end_and_retries(tmp_path, monkeypatch):
    import importlib.util
    from types import SimpleNamespace
    from unittest.mock import Mock

    source = Path(__file__).resolve().parents[3] / "tools/mt5_agent/collect.py"
    if not source.exists():
        pytest.skip("Windows collector excluded from backend image")
    spec = importlib.util.spec_from_file_location("mt5_collector", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setenv("MT5_EXPECTED_LOGIN", "123")
    monkeypatch.setenv("MT5_EXPECTED_SERVER", "expected")
    monkeypatch.setattr(module.time, "sleep", lambda _seconds: None)
    mock = Mock()
    mock.__version__ = "mock"
    mock.account_info.return_value = SimpleNamespace(login=123, server="expected")
    mock.terminal_info.return_value = SimpleNamespace(
        connected=True, build=1, maxbars=1000
    )
    mock.SYMBOL_CALC_MODE_CFDLEVERAGE = 4
    mock.symbol_info.return_value = SimpleNamespace(
        name="MOCK.suffix",
        trade_calc_mode=4,
        chart_mode=0,
        currency_profit="USD",
        currency_margin="USD",
        point=0.01,
        trade_contract_size=100,
        volume_min=0.01,
        volume_max=10,
        volume_step=0.01,
        digits=2,
        trade_tick_size=0.01,
    )

    class Rate:
        def __init__(self, stamp):
            self.stamp = stamp

        def __getitem__(self, key):
            assert key == "time"
            return self.stamp

        def tolist(self):
            return self.stamp, 100.0, 101.0, 99.0, 100.5, 1, 2, 0

    start = 1735689600
    mock.copy_rates_range.side_effect = [
        None,
        [Rate(start), Rate(start + 900), Rate(start + 1800)],
    ]
    args = SimpleNamespace(
        terminal=None,
        command="export-bars",
        symbol="MOCK.suffix",
        timeframe="M15",
        start="2025-01-01T00:00:00Z",
        end="2025-01-01T00:30:00Z",
        output=str(tmp_path / "export"),
        server_alias="mock",
    )
    module.collect(mock, args)
    manifest = publish(tmp_path / "export", tmp_path / "catalog", None)
    assert manifest["rows"] == 2
    assert manifest["last"] == start + 900
    assert manifest["spec"]["symbol"] == "MOCK.suffix"
    assert mock.copy_rates_range.call_count == 2
    assert mock.copy_rates_range.call_args.args[2].tzinfo is not None
    mock.shutdown.assert_called_once()


def test_stop_first_and_prior_spread(snapshot):
    _, _, manifest = snapshot
    start = manifest["start"]
    rows = [(start, 100, 102, 98, 100, 1, 2, 0)]
    result = simulate(
        rows, manifest, config(manifest, end=start + 900, stop="50", target="50")
    )
    assert result["quality"]["ambiguous_bars"] == 1
    assert result["trades"][0]["reason"] == "stop"
    assert result["trades"][0]["exit"] == 99.52
    prices = [100, 101, 102, 103, 90, 100, 99]
    rows = [
        (
            start + i * 900,
            price,
            price + 0.1,
            price - 0.1,
            price,
            1,
            2 if i < 6 else 99,
            0,
        )
        for i, price in enumerate(prices)
    ]
    result = simulate(
        rows,
        manifest,
        config(
            manifest,
            end=start + len(rows) * 900,
            strategy="ema_cross",
            fast=2,
            slow=3,
            direction="short",
            spread_mode="prior_bar",
        ),
    )
    assert (
        result["trades"][0]["exit"] == 99.03
    )  # last bar's aggregate spread of 99 points is unavailable at its open.


def replay_three(snapshot, candles, **settings):
    manifest = snapshot[2]
    manifest["spec"].update(tick_size=1, point=1)
    start = manifest["start"]
    bars = [(start + i * 900, *candle) for i, candle in enumerate(candles)]
    return simulate(
        bars,
        manifest,
        config(
            manifest,
            end=start + len(bars) * 900,
            strategy="three_candle",
            slippage=0,
            spread=0,
            commission=0,
            **settings,
        ),
    )


BREAK = [(15, 20, 10, 18), (18, 21, 12, 15), (15, 22, 14, 21)]


def test_wick_entry_and_previous_low_target(snapshot):
    trade = replay_three(snapshot, BREAK + [(21, 43, 18, 41)])["trades"][0]
    assert (trade["entry"], trade["initial_stop"], trade["exit"], trade["reason"]) == (
        22,
        12,
        42,
        "target",
    )
    assert not replay_three(snapshot, BREAK, entry_ticks=2)["trades"]
    assert not replay_three(snapshot, BREAK[:2] + [(22, 24, 20, 23)])["trades"]
    assert not replay_three(snapshot, BREAK, ema_period=2)["trades"]
    assert (
        replay_three(snapshot, BREAK[:2] + [(15, 43, 10, 39)])["trades"][0]["reason"]
        == "stop"
    )


def test_mirrored_break_and_two_sided_ambiguity(snapshot):
    sell = [(50 - o, 50 - lo, 50 - hi, 50 - c) for o, hi, lo, c in BREAK]
    t = replay_three(snapshot, sell)["trades"][0]
    assert (t["side"], t["entry"], t["initial_stop"], t["initial_target"]) == (
        "short",
        28,
        38,
        8,
    )
    both = replay_three(snapshot, [BREAK[0], (18, 21, 9, 15), (15, 22, 8, 20)])
    assert both["quality"]["ambiguous_bars"] == 1 and both["trades"] == []


def test_trail_protects_next_bar_and_may_cancel_target(snapshot):
    bars = BREAK + [(21, 35, 19, 33), (33, 46, 30, 43), (43, 44, 34, 36)]
    assert replay_three(snapshot, bars, trail_r=1)["trades"][0]["exit"] == 42
    t = replay_three(snapshot, bars, trail_r=1, disable_tp_on_trailing=True)["trades"][
        0
    ]
    assert (t["reason"], t["exit"], t["final_stop"]) == ("trailing_stop", 36, 36)
    with pytest.raises(ValueError):
        replay_three(snapshot, bars, trail_r=2, disable_tp_on_trailing=True)


def test_complete_timeframe_groups_and_closed_indicators(snapshot):
    bars = [bar for bar in BREAK for _ in range(2)]
    assert replay_three(snapshot, bars, timeframe="M30")["trades"][0]["entry"] == 22
    with pytest.raises(ValueError):
        replay_three(snapshot, bars, timeframe="M5")
    # Very bullish current close cannot retroactively qualify the prior RSI.
    assert not replay_three(snapshot, [(18, 21, 12, 19), *BREAK], rsi_period=2)[
        "trades"
    ]
    t = replay_three(snapshot, [(12, 20, 10, 11), *BREAK], rsi_period=2, stop=9)[
        "trades"
    ][0]
    assert t["initial_stop"] == 13


def test_replay_progress_counts_aggregated_candles(snapshot):
    _, root, manifest = snapshot
    folder, pinned = get_dataset(root, manifest["dataset_id"], 7)
    rows = read_bars(folder, pinned, manifest["start"], manifest["end"], 100)
    progress = []
    result = simulate(
        rows,
        pinned,
        config(
            manifest, strategy="three_candle", timeframe="H1", spread_mode="prior_bar"
        ),
        progress=progress.append,
    )
    assert len(result["candles"]) == 24
    assert progress == [n * 100 // 24 for n in range(1, 25)]
