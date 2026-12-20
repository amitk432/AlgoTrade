import gzip
import json
import os
from datetime import date, timedelta
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.backtesting import gold_options_straddle as gold
from app.core.config import settings
from app.gold import data
from app.repositories import backtest_repository
from app.routes import backtest_route
from app.services.backtest_exports import expire_exports, export_path
from app.services.backtest_timelines import TimelineWriter
from app.workers import algo_loop


def test_broker_outage_does_not_spawn_api_threads(monkeypatch):
    monkeypatch.setattr(settings, "low_memory_mode", True)
    monkeypatch.setattr(backtest_route, "_broker_reachable", lambda: False)
    with pytest.raises(HTTPException) as exc:
        backtest_route._enqueue_or_local(None, args=[], task_id="blocked")
    assert exc.value.status_code == 503
    assert "blocked" not in backtest_route._LOCAL_JOBS


async def test_oversize_rejected_before_fetch_or_insert(monkeypatch):
    monkeypatch.setattr(backtest_repository, "MAX_OPEN_RESULT_BYTES", 10)
    db = SimpleNamespace(scalar=AsyncMock(return_value=11))
    with pytest.raises(HTTPException) as exc:
        await backtest_route.get_saved_backtest("large", db, None)
    assert exc.value.status_code == 413
    db.scalar.assert_awaited_once()
    assert "octet_length" in str(db.scalar.await_args.args[0])
    assert await backtest_repository.save(db, result_json="₹" * 4) is None


@pytest.mark.parametrize("legacy", [True, False])
async def test_job_reads_summary_from_postgres(monkeypatch, legacy):
    value = {"trades": [{"detail": "£" * 70000}]}
    if not legacy:
        value["backtest_id"] = "saved"
    row = SimpleNamespace(result_json=json.dumps(value, ensure_ascii=False), backtest_code="saved")
    monkeypatch.setattr(backtest_route, "_job_metadata", lambda _: ("SUCCESS", {"saved_code": "saved"}))
    fetch = AsyncMock(return_value=row)
    monkeypatch.setattr(backtest_repository, "shared_by_code", fetch)
    response = await backtest_route.status("job", None, None)
    fetch.assert_awaited_once_with(None, "saved")
    result = json.loads("".join([chunk async for chunk in response.body_iterator]))
    assert result == {"status": "SUCCESS", "backtest_id": "saved", "result": {**value, "backtest_id": "saved"}}


async def test_gold_daily_spool_preserves_order_across_blocks(monkeypatch):
    start = date(2023, 1, 1)
    cfg = gold.GoldOptionsStraddleConfig(start, start + timedelta(days=64))
    monkeypatch.setattr(gold, "_latest_local_spot", lambda a, b: b)
    fetch = AsyncMock(return_value=([], []))
    monkeypatch.setattr(gold, "_fetch_spot_series", fetch)

    async def session(day, *_):
        return {"status": "traded", "trade": {
            "date": day.isoformat(), "net_pnl_usd": "1", "gross_pnl_usd": "2",
            "exit_reason": "scheduled", "timeline": [{"day": day.isoformat()}],
        }}

    monkeypatch.setattr(gold, "_simulate_one_session", session)
    writer = TimelineWriter(BytesIO())
    progress = []
    result = await gold.run_gold_options_straddle_backtest(cfg, timeline_sink=writer.append, progress=progress.append)
    assert [p["processed"] for p in progress] == list(range(0, 65, 4))
    assert all(p["total"] == 65 for p in progress)
    assert fetch.await_count == 2
    assert result["net_pnl_usd"] == "65.00"
    assert all("timeline" not in trade for trade in result["trades"])
    db = SimpleNamespace(execute=AsyncMock())
    await writer.save(db, 1)
    batches = [call.args[1] for call in db.execute.await_args_list]
    assert list(map(len, batches)) == [32, 32, 1]
    bars = [json.loads(gzip.decompress(row["bars_gz"]))[0]["day"] for batch in batches for row in batch]
    assert bars == [trade["date"] for trade in result["trades"]]


def test_replay_marks_match_exact_timestamps_and_repeat_lookups(monkeypatch):
    stamps = [0, 60, 14 * 86400, 14 * 86400 + 120]
    rows = [(stamp, 1, 2, 3, 4, 5) for stamp in stamps]
    monkeypatch.setattr(data, "read_series", lambda _, kind, a, b: [r for r in rows if a <= r[0] < b])
    series = data.ReplaySeries({}, "mark", 0, stamps[-1] + 60)
    assert list(series) == rows
    marks = data.ReplayMarks(series)
    for stamp in stamps:
        assert marks.get(stamp) == marks.get(stamp) == (1, 2, 3, 4)
        assert marks.get(stamp + 1) is None


def test_only_expired_job_files_are_removed(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "backtest_export_dir", tmp_path)
    keep = tmp_path / "other.json"
    keep.touch()
    os.utime(keep, (0, 0))
    recent = export_path(uuid4())
    recent.touch()
    for json_result in (False, True):
        expired = export_path(uuid4(), json_result=json_result)
        expired.touch()
        os.utime(expired, (0, 0))
    expire_exports(86400)
    assert set(tmp_path.iterdir()) == {keep, recent}


async def test_persistent_algo_does_not_wait_for_smtp(monkeypatch):
    flush = AsyncMock()
    monkeypatch.setattr(algo_loop, "run_active_algos_tick", AsyncMock(return_value=1))
    monkeypatch.setattr(algo_loop, "flush_pending_emails", flush)
    assert await algo_loop.run_once(drain_emails=False) == 1
    flush.assert_not_awaited()


def test_per_asset_defaults_and_explicit_sizes():
    from app.schemas.algo_schemas import AlgoStrategyPayload
    from app.schemas.backtest_schemas import StraddleSummaryRequest
    from app.services.gold_options_runs import GoldOptionsStraddleRequest

    dates = {"start_date": "2026-09-01", "end_date": "2026-09-02"}
    btc = StraddleSummaryRequest(**dates)
    xaut = GoldOptionsStraddleRequest(**dates)
    assert btc.lot_size == 100
    assert xaut.lots_per_leg == 1000
    assert btc.initial_capital_usd == xaut.initial_capital_usd == 1000
    assert StraddleSummaryRequest(**dates, initial_capital_usd=250).initial_capital_usd == 250
    assert GoldOptionsStraddleRequest(**dates, lots_per_leg=3).lots_per_leg == 3
    for symbol, lots in (("BTC", 100), ("XAUT", 1000)):
        assert AlgoStrategyPayload(name="New", symbol=symbol).lots_per_leg == lots
        assert AlgoStrategyPayload(name="Saved", symbol=symbol, lots_per_leg=7).lots_per_leg == 7
