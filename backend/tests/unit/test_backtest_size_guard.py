import asyncio

from app.repositories import backtest_repository as repo


def test_oversize_result_is_not_saved(monkeypatch):
    monkeypatch.setattr(repo, "MAX_OPEN_RESULT_BYTES", 10)
    # Returns before touching the session, so no DB is needed.
    assert asyncio.run(repo.save(None, backtest_code="X", result_json="x" * 11)) is None
