from contextlib import closing
from dataclasses import asdict
from datetime import UTC, datetime, time
from json import dumps, loads
from pathlib import Path

from app.backtesting import btc_straddle
from app.core.exceptions import InsufficientHistory
from app.repositories import backtest_repository, strategy_repository
from app.services import option_ticks
from app.services.tick_preflight import (
    straddle_session_coverage,
    timed_windows,
)
from app.strategies.btc_atm_straddle import IST, KIND

_COMPLETENESS_CACHE: dict[str, tuple[tuple[tuple[str, int, int], ...], dict]] = {}
_TMP_COMPLETENESS_CACHE = Path("/tmp/algo_completeness_cache.json")


async def history(session):
    return await backtest_repository.recent(session)


def straddle_dates():
    try:
        with closing(option_ticks.connect()) as store:
            first, last = option_ticks.coverage(store)
    except InsufficientHistory:
        return {"start_date": None, "end_date": None}
    return {
        key: stamp.replace(tzinfo=UTC).astimezone(IST).date() if stamp else None
        for key, stamp in (("start_date", first), ("end_date", last))
    }


def _completeness_fingerprint(base: Path) -> tuple[tuple[str, int, int], ...]:
    refreshed = option_ticks.cache_directory() / "trades.duckdb"
    trades_path = refreshed if refreshed.is_file() else base / "trades.duckdb"
    files = (
        ("unified", base / "btc_archive.duckdb"),
        ("trades", trades_path),
        ("candles", base / "delta_candles_1m.duckdb"),
        ("deribit_daily", base / "deribit_daily_usd.duckdb"),
        ("report", base / "completeness_report.json"),
    )
    sig: list[tuple[str, int, int]] = []
    for label, path in files:
        if path.is_file():
            st = path.stat()
            sig.append((label, st.st_size, int(st.st_mtime)))
    return tuple(sig)


def archive_completeness():
    """Return combined offline coverage metrics and per-day tick/candle availability map."""
    base = option_ticks.archive_directory()
    cache_key = str(base.resolve())
    fingerprint = _completeness_fingerprint(base)

    mem_entry = _COMPLETENESS_CACHE.get(cache_key)
    if mem_entry is not None and mem_entry[0] == fingerprint:
        return mem_entry[1]

    fp_list = [list(item) for item in fingerprint]
    for cache_path, require_key in ((base / "completeness_cache.json", False), (_TMP_COMPLETENESS_CACHE, True)):
        if cache_path.is_file():
            try:
                cached = loads(cache_path.read_text())
                if (
                    (not require_key or cached.get("cache_key") == cache_key)
                    and cached.get("fingerprint") == fp_list
                    and isinstance(cached.get("payload"), dict)
                ):
                    payload = cached["payload"]
                    _COMPLETENESS_CACHE[cache_key] = (fingerprint, payload)
                    return payload
            except (OSError, ValueError):
                pass

    report_file = base / "completeness_report.json"
    summary_meta = {}
    if report_file.is_file():
        try:
            raw = loads(report_file.read_text())
            summary_meta = {
                "total_real_option_ticks": raw.get("total_real_option_ticks"),
                "total_1m_bars": raw.get("total_1m_bars"),
                "deribit_ticks": raw.get("deribit_ticks", {}).get("total_ticks"),
                "deribit_span": [
                    raw.get("deribit_ticks", {}).get("first_trade_utc"),
                    raw.get("deribit_ticks", {}).get("last_trade_utc"),
                ],
            }
        except (OSError, ValueError):
            pass

    with closing(option_ticks.connect()) as store:
        first, last = option_ticks.coverage(store)
        c_table = option_ticks.candles_table(store, "candles_1m")
        idx_table = option_ticks.candles_table(store, "index_1m")
        has_d = option_ticks.has_deribit(store)
        tick_where = "" if has_d else "WHERE expiry >= ?"
        tick_args = [] if has_d else [option_ticks.DERIBIT_CUTOFF_EXPIRY]
        tick_rows = store.execute(
            f"""
            SELECT traded_at::DATE AS d, count(DISTINCT time_bucket(INTERVAL '15 minutes', traded_at)) AS b
            FROM ticks {tick_where} GROUP BY 1 ORDER BY 1
            """,
            tick_args,
        ).fetchall()
        tick_days = {d.isoformat(): int(b) for d, b in tick_rows}
        total_ticks = int(store.execute("SELECT count(*) FROM ticks").fetchone()[0])

        candle_days: set[str] = set()
        index_bars = option_bars = 0
        if idx_table is not None:
            index_bars = int(store.execute(f"SELECT count(*) FROM {idx_table}").fetchone()[0])
        if c_table is not None:
            option_bars = int(store.execute(f"SELECT count(*) FROM {c_table}").fetchone()[0])
            candle_days = {
                r[0].isoformat()
                for r in store.execute(
                    f"SELECT DISTINCT (time_utc + INTERVAL '5 hours 30 minutes')::DATE FROM {c_table}"
                ).fetchall()
            }

        deribit_daily_ticks = deribit_index_bars = 0
        contract_days: set[str] = set()
        if has_d:
            deribit_daily_ticks = int(store.execute("SELECT count(*) FROM deribit.ticks").fetchone()[0])
            deribit_index_bars = int(store.execute("SELECT count(*) FROM deribit.index_1m").fetchone()[0])
            contract_days = {
                r[0].isoformat()
                for r in store.execute(
                    "SELECT DISTINCT expiry FROM deribit.contracts ORDER BY 1"
                ).fetchall()
            }
        elif option_ticks.has_table(store, "contracts"):
            contract_days = {
                r[0].isoformat()
                for r in store.execute(
                    "SELECT DISTINCT expiry FROM contracts WHERE expiry < ? ORDER BY 1",
                    [option_ticks.DERIBIT_CUTOFF_EXPIRY],
                ).fetchall()
            }

    all_days = set(tick_days) | candle_days | contract_days
    date_status = {d: "available" for d in sorted(all_days)}
    total_option_records = total_ticks + deribit_daily_ticks + option_bars
    total_index_bars = index_bars + deribit_index_bars

    payload = {
        "start_date": first.replace(tzinfo=UTC).astimezone(IST).date().isoformat() if first else None,
        "end_date": last.replace(tzinfo=UTC).astimezone(IST).date().isoformat() if last else None,
        "first_utc": first.isoformat() + "Z" if first else None,
        "last_utc": last.isoformat() + "Z" if last else None,
        "delta_ticks": total_ticks,
        "delta_index_1m_bars": index_bars,
        "delta_option_1m_bars": option_bars,
        "deribit_daily_ticks": deribit_daily_ticks,
        "deribit_index_1m_bars": deribit_index_bars,
        "total_option_records": total_option_records,
        "total_index_bars": total_index_bars,
        "total_covered_days": len(date_status),
        "date_status": date_status,
        **summary_meta,
    }
    _COMPLETENESS_CACHE[cache_key] = (fingerprint, payload)
    encoded = dumps({"cache_key": cache_key, "fingerprint": fp_list, "payload": payload})
    for cache_path in (base / "completeness_cache.json", _TMP_COMPLETENESS_CACHE):
        try:
            cache_path.write_text(encoded)
            break
        except OSError:
            continue
    return payload


async def run_straddle(session, request, *, progress=lambda _: None):
    start = int(datetime.combine(request.start_date, time.min, IST).timestamp())
    end = int(request.exit_on(request.end_date).timestamp())
    excluded, note = straddle_session_coverage(
        timed_windows(request.start_date, request.end_date, request, request.weekdays),
        progress=progress,
    )
    report = await btc_straddle.simulate(
        start, end, request, weekdays=request.weekdays, excluded_dates=excluded, progress=progress,
        cutoff=option_ticks.utc_time(datetime.now(UTC).timestamp()),
    )
    strategy = await strategy_repository.built_in(
        session, kind=KIND, name="BTC ATM Short Straddle"
    )
    row = await backtest_repository.save(
        session,
        strategy_id=strategy.id,
        symbol="BTCUSD",
        return_pct=report.return_pct,
        drawdown_pct=report.drawdown_pct,
    )
    capital = float(request.initial_capital_usd)
    return {
        "report_id": row.id,
        **asdict(report),
        "initial_capital_usd": capital,
        "ending_equity_usd": round(capital * (1 + report.return_pct / 100), 2),
        "weekdays": ",".join(map(str, sorted(request.weekdays))),
        "coverage_skipped_dates": [day.isoformat() for day in sorted(excluded)],
        "coverage_note": note if excluded else "",
    }
