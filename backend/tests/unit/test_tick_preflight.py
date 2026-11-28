from datetime import date, datetime, time
from zipfile import ZipFile

import pytest

from app.core.exceptions import InsufficientHistory
from app.services import option_ticks, tick_preflight, tick_refresh
from app.services.tick_import import convert
from app.services.tick_preflight import require_tick_coverage
from app.services.tick_refresh import archive_records
from app.strategies.btc_atm_straddle import StraddleRules

HEADER = "product_symbol,price,size,timestamp,buyer_role\n"


def row(minute):
    return f"C-BTC-90000-020125,12,1,2025-01-01 12:{minute}:00,taker\n"


def test_preflight_imports_exchange_archive_before_allowing_replay(
    tmp_path, monkeypatch
):
    archive = tmp_path / "options-data"
    source = tmp_path / "Options"
    source.mkdir()
    inbox = archive / "inbox"
    inbox.mkdir(parents=True)
    original = source / "BTC_2025-01.csv"
    original.write_text(HEADER + row("02") * 2)
    convert(source, archive / "trades.duckdb")
    monkeypatch.setattr(option_ticks, "closed_utc_cutoff", lambda: datetime(2025, 1, 2))
    monkeypatch.delenv("DELTA_HISTORY_AUTHORIZATION", raising=False)
    window = [(datetime(2025, 1, 1, 12), datetime(2025, 1, 1, 12, 30))]
    with pytest.raises(InsufficientHistory, match="1 missing 15-minute interval"):
        require_tick_coverage(window, root=archive)

    download = inbox / "options-trades-daily-BTC-2025-01-01.csv.zip"
    with ZipFile(download, "w") as archive_file:
        archive_file.writestr("BTC_2025-01-01.csv", HEADER + row("02") + row("17"))
    require_tick_coverage(window, root=archive)
    cached = option_ticks.cache_directory(archive) / "trades.duckdb"
    updated = cached.stat().st_mtime_ns
    with option_ticks.connect(archive) as store:
        assert store.execute("SELECT count(*) FROM ticks").fetchone() == (3,)
    download.unlink()
    require_tick_coverage(window, root=archive)
    assert cached.stat().st_mtime_ns == updated


def test_delta_monthly_listing_uses_india_exports():
    import httpx

    def respond(request):
        assert request.url.path == "/v2/trades_history/files/monthly"
        assert request.headers["Authorization"] == "test"
        return httpx.Response(
            200,
            json={
                "success": True,
                "result": {
                    "india": [{"file_name": "india"}],
                    "global": [{"file_name": "global"}],
                },
            },
        )

    with httpx.Client(
        transport=httpx.MockTransport(respond), headers={"Authorization": "test"}
    ) as client:
        assert archive_records(client, "/files/monthly") == [{"file_name": "india"}]


def test_partial_coverage_uses_entry_dates_and_skips_unfinished_sessions(monkeypatch):
    first = datetime(2025, 1, 1).date()
    last = datetime(2025, 1, 4).date()
    rules = StraddleRules(entry_time=time(0, 5), exit_time=time(0, 30))

    def check(required, **_):
        return {datetime(2025, 1, 1, 18, 30)} & required, ""

    monkeypatch.setattr(tick_preflight, "check_tick_coverage", check)
    skipped, _ = tick_preflight.straddle_session_coverage(
        tick_preflight.timed_windows(first, last, rules), cutoff=datetime(2025, 1, 3)
    )
    assert sorted(day.isoformat() for day in skipped) == ["2025-01-02", "2025-01-04"]


def test_current_session_is_partial_if_archive_ends_inside_final_bucket(tmp_path):
    archive = tmp_path / "options-data"
    source = tmp_path / "Options"
    source.mkdir()
    (source / "BTC_2025-01.csv").write_text(HEADER + row("02"))
    convert(source, archive / "trades.duckdb")
    bucket = datetime(2025, 1, 1, 12)
    assert not tick_preflight.missing_buckets({bucket}, archive)
    assert tick_preflight.missing_buckets(
        {bucket}, archive, session_ends={bucket: datetime(2025, 1, 1, 12, 10)}
    ) == {bucket}


def test_delta_fetch_downloads_only_requested_dates_and_reuses_cached_exports(tmp_path, monkeypatch):
    downloaded = []

    def records(client, suffix, **parameters):
        assert suffix != "/files/monthly"
        if suffix == "/files/daily":
            return [
                {"file_name": f"options-trades-daily-BTC-2025-01-{day:02}.csv.zip", "size": 42}
                for day in (1, 2)
            ]
        return [{"url": parameters["key"]}]

    def download(location, path):
        downloaded.append(location)
        path.touch()

    monkeypatch.setattr(tick_refresh, "archive_records", records)
    monkeypatch.setattr(tick_refresh, "save_download", download)
    for _ in range(2):
        tick_refresh.fetch_exports({date(2025, 1, 2)}, tmp_path, "test")
    assert downloaded == ["options-trades-daily-BTC-2025-01-02.csv.zip"]


def test_preflight_merges_updates_into_existing_duckdb_without_raw_csvs(
    tmp_path, monkeypatch
):
    archive = tmp_path / "options-data"
    source = tmp_path / "Options"
    source.mkdir()
    inbox = archive / "inbox"
    inbox.mkdir(parents=True)
    original = source / "BTC_2025-01.csv"
    original.write_text(HEADER + row("02") * 2)
    convert(source, archive / "trades.duckdb")
    original.unlink()
    monkeypatch.setattr(option_ticks, "closed_utc_cutoff", lambda: datetime(2025, 1, 2))
    monkeypatch.delenv("DELTA_HISTORY_AUTHORIZATION", raising=False)
    download = inbox / "options-trades-daily-BTC-2025-01-01.csv.zip"
    with ZipFile(download, "w") as archive_file:
        archive_file.writestr("BTC_2025-01-01.csv", HEADER + row("02") + row("17"))
    window = [(datetime(2025, 1, 1, 12), datetime(2025, 1, 1, 12, 30))]
    require_tick_coverage(window, root=archive)
    with option_ticks.connect(archive) as store:
        assert store.execute("SELECT count(*) FROM ticks").fetchone() == (3,)
