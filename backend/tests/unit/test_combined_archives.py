from datetime import date, time
from decimal import Decimal

import duckdb
import pytest

from app.strategies.btc_atm_straddle import StraddleRules


def test_combined_options_attaches_and_normalizes_venues(tmp_path):
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    from scripts.combined_options import summary

    delta_db = tmp_path / "trades.duckdb"
    with duckdb.connect(str(delta_db)) as db:
        db.execute(
            """
            CREATE TABLE ticks (
                expiry DATE, symbol VARCHAR, traded_at TIMESTAMP,
                price DECIMAL(18,8), size DECIMAL(18,8), buyer_role VARCHAR,
                sequence BIGINT, source_file VARCHAR
            )
            """
        )
        db.execute(
            "INSERT INTO ticks VALUES ('2026-11-28', 'C-BTC-60000-281126', '2026-11-28 04:30:00', 500, 10, 'taker', 1, 'f1')"
        )

    deribit_db = tmp_path / "deribit.duckdb"
    with duckdb.connect(str(deribit_db)) as db:
        db.execute(
            """
            CREATE TABLE ticks (
                expiry DATE, instrument VARCHAR, symbol VARCHAR, traded_at TIMESTAMP,
                trade_id BIGINT, trade_seq BIGINT, price DECIMAL(18,8), index_price DECIMAL(18,8),
                amount DECIMAL(18,8), direction VARCHAR, special_trade BOOLEAN,
                source_file VARCHAR, past_expiry BOOLEAN
            )
            """
        )
        db.execute(
            "INSERT INTO ticks VALUES ('2026-11-28', 'BTC-28NOV26-60000-C', 'C-BTC-60000-281126', '2026-11-28 04:30:00', 1, 1, 0.01, 60000, 0.5, 'buy', false, 'f2', false)"
        )

    candles_db = tmp_path / "delta_candles_1m.duckdb"
    with duckdb.connect(str(candles_db)) as db:
        db.execute("CREATE TABLE index_1m (time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE)")
        db.execute("INSERT INTO index_1m VALUES ('2026-11-28 04:30:00', 60000, 60000, 60000, 60000)")
        db.execute("CREATE TABLE candles_1m (expiry DATE, symbol VARCHAR, side VARCHAR, strike DOUBLE, candle_type VARCHAR, time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE)")
        db.execute("INSERT INTO candles_1m VALUES ('2026-11-28', 'C-BTC-60000-281126', 'C', 60000, 'mark', '2026-11-28 04:30:00', 500, 500, 500, 500, 0)")

    report = summary(tmp_path)
    assert report["combined_ticks_total"] == 2
    assert len(report["by_venue"]) == 2
    assert report["delta_1m_candles"]["index_1m_bars"] == 1
    assert report["delta_1m_candles"]["option_1m_bars"] == 1


def test_candle_straddle_replay_from_1m_candles(tmp_path):
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
    from scripts.candle_straddle_backtest import replay_from_candles

    candles_db = tmp_path / "delta_candles_1m.duckdb"
    with duckdb.connect(str(candles_db)) as db:
        db.execute("CREATE TABLE index_1m (time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE)")
        db.execute("INSERT INTO index_1m VALUES ('2026-11-28 04:30:00', 60000, 60000, 60000, 60000)")
        db.execute("CREATE TABLE candles_1m (expiry DATE, symbol VARCHAR, side VARCHAR, strike DOUBLE, candle_type VARCHAR, time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE)")
        # 10:00 IST = 04:30 UTC, 10:02 IST = 04:32 UTC
        for minute, c_px, p_px in [(30, 500, 400), (31, 450, 350)]:
            ts = f"2026-11-28 04:{minute:02d}:00"
            db.execute("INSERT INTO candles_1m VALUES ('2026-11-28', 'C-BTC-60000-281126', 'C', 60000, 'mark', ?, ?, ?, ?, ?, 0)", [ts, c_px, c_px, c_px, c_px])
            db.execute("INSERT INTO candles_1m VALUES ('2026-11-28', 'P-BTC-60000-281126', 'P', 60000, 'mark', ?, ?, ?, ?, ?, 0)", [ts, p_px, p_px, p_px, p_px])

    rules = StraddleRules(entry_time=time(10, 0), exit_time=time(10, 2))
    res = replay_from_candles(candles_db, date(2026, 11, 28), time(10, 0), rules)
    assert res is not None
    assert res["source"] == "delta_1m_mark"
    assert res["strike"] == "60000"
    assert Decimal(res["pnl_points"]) == Decimal(100)


def test_hybrid_engine_selects_index_spot_bridges_gaps_and_applies_costs(tmp_path, monkeypatch):
    import asyncio

    from app.backtesting import btc_straddle
    from app.services import option_ticks
    from app.services.tick_preflight import straddle_session_coverage, timed_windows

    ticks_db = tmp_path / "trades.duckdb"
    candles_db = tmp_path / "delta_candles_1m.duckdb"
    with duckdb.connect(str(ticks_db)) as db:
        db.execute(
            "CREATE TABLE ticks (expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, price DECIMAL(18,8), size DECIMAL(18,8), buyer_role VARCHAR, sequence BIGINT, source_file VARCHAR)"
        )
        # Minute 04:30 UTC (10:00 IST): 60000 pair exists in ticks, while 60200 ticks would skew parity upward.
        db.execute("INSERT INTO ticks VALUES ('2026-11-28', 'C-BTC-60000-281126', '2026-11-28 04:30:00', 500, 1, 'maker', 1, 'a.csv')")
        db.execute("INSERT INTO ticks VALUES ('2026-11-28', 'P-BTC-60000-281126', '2026-11-28 04:30:00', 400, 1, 'maker', 2, 'a.csv')")
        db.execute("INSERT INTO ticks VALUES ('2026-11-28', 'C-BTC-60200-281126', '2026-11-28 04:30:00', 900, 1, 'maker', 3, 'a.csv')")
        db.execute("INSERT INTO ticks VALUES ('2026-11-28', 'P-BTC-60200-281126', '2026-11-28 04:30:00', 100, 1, 'maker', 4, 'a.csv')")
        db.execute("CREATE TABLE contracts AS SELECT expiry, symbol, split_part(symbol,'-',1) AS side, split_part(symbol,'-',3)::DECIMAL(18,8) AS strike, min(traded_at) AS first_trade, max(traded_at) AS last_trade FROM ticks GROUP BY ALL")
        db.execute('CREATE TABLE source_files AS SELECT source_file, count(*) AS "rows", min(traded_at) AS first_trade, max(traded_at) AS last_trade FROM ticks GROUP BY 1')
        db.execute("CREATE TABLE archive_buckets AS SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket FROM ticks GROUP BY 1")

    with duckdb.connect(str(candles_db)) as db:
        db.execute("CREATE TABLE index_1m (time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE)")
        db.execute("INSERT INTO index_1m VALUES ('2026-11-28 04:30:00', 60000, 60000, 60000, 60000)")
        db.execute("CREATE TABLE candles_1m (expiry DATE, symbol VARCHAR, side VARCHAR, strike DOUBLE, candle_type VARCHAR, time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE)")
        # 2026-11-27 (gap date, candle-only) + 2026-11-28 04:31..04:33 exit mark fallback
        for d, exp in [("2026-11-27", "271126"), ("2026-11-28", "281126")]:
            for minute, c_px, p_px in [(15, 500, 400), (29, 500, 400), (30, 500, 400), (31, 450, 350), (32, 425, 325)]:
                ts = f"{d} 04:{minute:02d}:00"
                db.execute(f"INSERT INTO candles_1m VALUES ('{d}', 'C-BTC-60000-{exp}', 'C', 60000, 'mark', ?, ?, ?, ?, ?, 0)", [ts, c_px, c_px, c_px, c_px])
                db.execute(f"INSERT INTO candles_1m VALUES ('{d}', 'P-BTC-60000-{exp}', 'P', 60000, 'mark', ?, ?, ?, ?, ?, 0)", [ts, p_px, p_px, p_px, p_px])
            db.execute(f"INSERT INTO index_1m VALUES ('{d} 04:30:00', 60000, 60000, 60000, 60000)")

    rules = StraddleRules(entry_time=time(10, 0), exit_time=time(10, 3), stop_loss={"unit": "points", "value": 1000}, take_profit={"unit": "points", "value": 1000})
    wins = list(timed_windows(date(2026, 11, 27), date(2026, 11, 28), rules))
    excluded, _ = straddle_session_coverage(wins, root=tmp_path, cutoff=__import__("datetime").datetime(2026, 11, 28, 5, 0))
    assert not excluded

    orig_connect = option_ticks.connect
    monkeypatch.setattr(option_ticks, "connect", lambda root=None: orig_connect(tmp_path))
    monkeypatch.setattr(option_ticks, "archive_directory", lambda root=None: tmp_path)
    summary = asyncio.run(
        btc_straddle.summarize_inr(
            date(2026, 11, 27),
            date(2026, 11, 28),
            time(10, 0),
            rules,
            100,
            fee_bps=Decimal(3),
            slippage_points=Decimal(5),
        )
    )
    assert summary["traded_sessions"] == 2
    assert summary["data_sources"] == {"ticks": 0, "hybrid": 1, "candles_1m": 1}
    assert Decimal(summary["total_costs_inr"]) > 0
    assert Decimal(summary["net_pnl_inr"]) < Decimal(summary["gross_pnl_inr"])


@pytest.mark.parametrize("mixed_units", [False, True])
def test_multi_range_automation_runs_distinct_periods(tmp_path, monkeypatch, mixed_units):
    from app.backtesting import automation
    from app.schemas.backtest_schemas import StraddleAutomationRequest
    from app.services import option_ticks

    ticks_db = tmp_path / "trades.duckdb"
    candles_db = tmp_path / "delta_candles_1m.duckdb"
    with duckdb.connect(str(ticks_db)) as db:
        db.execute("CREATE TABLE ticks (expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, price DECIMAL(18,8), size DECIMAL(18,8), buyer_role VARCHAR, sequence BIGINT, source_file VARCHAR)")
        db.execute("CREATE TABLE contracts (expiry DATE, symbol VARCHAR, side VARCHAR, strike DECIMAL(18,8), first_trade TIMESTAMP, last_trade TIMESTAMP)")
        db.execute("CREATE TABLE source_files AS SELECT 'empty.csv'::VARCHAR AS source_file, 0 AS \"rows\", TIMESTAMP '2026-11-27 00:00:00' AS first_trade, TIMESTAMP '2026-11-28 23:59:00' AS last_trade")
        db.execute("CREATE TABLE archive_buckets (bucket TIMESTAMP)")
    with duckdb.connect(str(candles_db)) as db:
        db.execute("CREATE TABLE index_1m (time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE)")
        db.execute("CREATE TABLE candles_1m (expiry DATE, symbol VARCHAR, side VARCHAR, strike DOUBLE, candle_type VARCHAR, time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE)")
        for d, exp, drop in [("2026-11-27", "271126", 50), ("2026-11-28", "281126", 100)]:
            db.execute(f"INSERT INTO index_1m VALUES ('{d} 04:30:00', 60000, 60000, 60000, 60000)")
            for minute, dlt in [(30, 0), (31, drop), (32, drop)]:
                ts = f"{d} 04:{minute:02d}:00"
                db.execute(f"INSERT INTO candles_1m VALUES ('{d}', 'C-BTC-60000-{exp}', 'C', 60000, 'mark', ?, ?, ?, ?, ?, 0)", [ts, 500 - dlt, 500 - dlt, 500 - dlt, 500 - dlt])
                db.execute(f"INSERT INTO candles_1m VALUES ('{d}', 'P-BTC-60000-{exp}', 'P', 60000, 'mark', ?, ?, ?, ?, ?, 0)", [ts, 400 - dlt, 400 - dlt, 400 - dlt, 400 - dlt])

    orig_connect = option_ticks.connect
    monkeypatch.setattr(option_ticks, "connect", lambda root=None: orig_connect(tmp_path))
    req = StraddleAutomationRequest(
        start_date=date(2026, 11, 27),
        end_date=date(2026, 11, 28),
        date_ranges=[
            {"label": "Day 1", "start_date": "2026-11-27", "end_date": "2026-11-27"},
            {"label": "Day 2", "start_date": "2026-11-28", "end_date": "2026-11-28"},
        ],
        entry_from="10:00",
        entry_to="10:00",
        exit_from="10:02",
        exit_to="10:02",
        entry_single_time=True,
        exit_single_time=True,
        stop_losses_usd=[Decimal(100)],
        take_profits_usd=[Decimal(100)],
        fee_bps=Decimal(3),
        **(
            {
                "stop_losses": [300, 300],
                "stop_loss_unit": "points",
                "take_profits": [10],
                "take_profit_unit": "percent",
            }
            if mixed_units
            else {}
        ),
    )
    assert automation.automation_plan(req)["configurations"] == 2
    out_dir = tmp_path / "batch"
    out_dir.mkdir()
    report = automation.run_batch(req, out_dir, lambda _: None)
    assert report["combinations"] == 2
    assert {r["period_label"]: r["gross_usd"] for r in report["top"]} == {"Day 1": 10.0, "Day 2": 20.0}
    assert all(r["fees_usd"] > 0 and r["net_usd"] < r["gross_usd"] for r in report["top"])
    from app.services.automation_results import run_page

    rows = run_page(out_dir / "runs.jsonl.gz", 0, 2, "thresholds", "asc")
    if mixed_units:
        assert all(r["take_profit_exits"] == 1 and r["scheduled_exits"] == 0 for r in rows)
        assert all((r["stop_value"], r["stop_unit"]) == (300, "points") for r in rows)
        assert all((r["take_value"], r["take_unit"]) == (10, "percent") for r in rows)
    else:
        assert all(r["scheduled_exits"] == 1 and r["take_usd"] == 100 for r in rows)
