import asyncio
import sqlite3
from datetime import UTC, date, datetime, time
from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.backtesting import btc_straddle
from app.schemas.backtest_schemas import StraddleBacktestRequest, StraddleSummaryRequest
from app.services import option_archive_services
from app.strategies.btc_atm_straddle import (
    IST,
    StraddleRules,
    sessions,
    short_return,
    short_trade,
)


@pytest.mark.parametrize(
    ("exit_call", "exit_put", "expected"),
    [(90, 60, -0.50), (30, 20, 0.50), (95, 65, -0.60), (45, 35, 0.20)],
)
def test_combined_exit_fill(exit_call, exit_put, expected):
    calls = {0: (Decimal(60), Decimal(exit_call)), 60: (Decimal(60), Decimal(45))}
    puts = {0: (Decimal(40), Decimal(exit_put)), 60: (Decimal(40), Decimal(35))}
    assert short_return(0, 120, calls, puts) == expected


def test_missing_minute_cannot_be_skipped_to_reach_a_target():
    calls = {0: (Decimal(60), Decimal(60)), 60: (Decimal(60), Decimal(20))}
    puts = {0: (Decimal(40), Decimal(40)), 120: (Decimal(40), Decimal(20))}
    assert short_return(0, 180, calls, puts) is None


def test_scheduled_exit_ignores_later_premium_moves():
    calls = {0: (Decimal(60), Decimal(55)), 60: (Decimal(55), Decimal(120))}
    puts = {0: (Decimal(40), Decimal(35)), 60: (Decimal(35), Decimal(60))}
    assert short_return(0, 60, calls, puts) == 0.10


def test_inr_summary_includes_intraday_drawdown_and_scales_by_lots(monkeypatch):
    def from_marks(entry, closes):
        stamp = int(entry.timestamp())
        calls = {
            stamp + i * 60: (Decimal(60), Decimal(mark - 40))
            for i, mark in enumerate(closes)
        }
        puts = {minute: (Decimal(40), Decimal(40)) for minute in calls}
        premium = short_trade(stamp, stamp + len(closes) * 60, calls, puts)
        return btc_straddle.StraddleTrade(
            Decimal(65000), Decimal(65000), "call", "put", premium
        )

    async def replay(*args):
        first = datetime(2026, 11, 15, 23, 58, tzinfo=IST)
        last = datetime(2026, 11, 17, 23, 58, tzinfo=IST)
        yield first, None, from_marks(first, [70, 120, 80])
        yield None, None, None
        yield last, None, from_marks(last, [85, 155])

    monkeypatch.setattr(btc_straddle, "replay_sessions", replay)
    result = asyncio.run(
        btc_straddle.summarize_inr(
            date(2026, 11, 15), date(2026, 11, 17), time(23, 58), StraddleRules(), 100
        )
    )
    rows = result.pop("trades")
    assert result == {
        "inr_per_usd": "85",
        "gross_pnl_inr": "-297.50",
        "return_pct": "-17.50",
        "gross_profit_inr": "170.00",
        "gross_loss_inr": "467.50",
        "max_drawdown_inr": "595.00",
        "traded_sessions": 2,
        "requested_sessions": 3,
        "entry_price_totals": {
            "ce_usd": "120",
            "pe_usd": "80",
            "combined_usd": "200",
            "credit_usd": "20.00",
        },
    }
    assert [row["date"] for row in rows] == ["2026-11-15", "2026-11-17"]
    assert rows[0] == {
        "date": "2026-11-15",
        "exit_reason": "scheduled_exit",
        "strike": "65000",
        "spot_at_entry": "65000",
        "cumulative_pnl_inr": "170.00",
        "holding_minutes": 3,
        "combined_entry_price_usd": "100",
        "ce": {
            "symbol": "call",
            "entry_ist": "2026-11-15T23:58+05:30",
            "entry_price": "60",
            "exit_ist": "2026-11-16T00:01+05:30",
            "exit_price": "40",
            "gross_pnl_inr": "170.00",
            "return_pct": "33.33",
        },
        "pe": {
            "symbol": "put",
            "entry_ist": "2026-11-15T23:58+05:30",
            "entry_price": "40",
            "exit_ist": "2026-11-16T00:01+05:30",
            "exit_price": "40",
            "gross_pnl_inr": "0.00",
            "return_pct": "0.00",
        },
        "gross_pnl_inr": "170.00",
        "return_pct": "20.00",
    }
    assert rows[1]["ce"]["exit_price"] == "115"
    assert rows[1]["gross_pnl_inr"] == "-467.50"


def test_summary_entry_time_round_trip_uses_next_expiry(monkeypatch):
    request = StraddleSummaryRequest(
        start_date="2026-11-16", end_date="2026-11-16", entry_time="10:pm"
    )
    request = StraddleSummaryRequest.model_validate(request.model_dump(mode="json"))

    async def find(day, entry, expiry, rules, **kwargs):
        assert day == date(2026, 11, 17)
        assert expiry - entry == (19 * 60 + 30) * 60

    monkeypatch.setattr(btc_straddle, "find_trade", find)

    async def replay():
        return [
            row
            async for row in btc_straddle.replay_sessions(
                request.start_date,
                request.end_date,
                request.entry_time,
                StraddleRules(),
            )
        ]

    assert len(asyncio.run(replay())) == 1


def test_backtest_selects_atm_from_the_exact_ist_entry_open(monkeypatch):
    entry = int(datetime(2026, 11, 17, 4, 30, tzinfo=UTC).timestamp())
    expiry = int(datetime(2026, 11, 17, 12, 0, tzinfo=UTC).timestamp())
    assert list(sessions(entry, expiry)) == [(date(2026, 11, 17), entry, expiry)]
    assert list(sessions(entry + 1, expiry)) == []

    def pairs(day, stamp, exit_at, *, root):
        assert (day, stamp, exit_at) == (date(2026, 11, 17), entry, expiry)
        return {64900: (["call"], ["put"]), 65000: (["other-call"], ["other-put"])}

    async def fetch(path, **params):
        assert path == "history/candles"
        assert (params["symbol"], params["resolution"]) == (".DEXBTUSD", "1m")
        return [
            {"time": entry + 60, "open": 65000},
            {"time": entry, "open": 64930, "close": 65000},
        ]

    def marks(names, start, end, *, root):
        assert (start, end) == (entry, expiry)
        return {
            entry: {
                "call": (Decimal(60), Decimal(30)),
                "put": (Decimal(40), Decimal(20)),
            }[names[0]]
        }

    monkeypatch.setattr(btc_straddle, "same_day_pairs", pairs)
    monkeypatch.setattr(btc_straddle, "fetch", fetch)
    monkeypatch.setattr(btc_straddle, "option_marks", marks)
    result = asyncio.run(btc_straddle.simulate(entry, expiry))
    assert result == btc_straddle.StraddleResult(50, 0, 1, 1)


@pytest.mark.parametrize(("price", "expected"), [(110, -0.10), (70, 0.30)])
def test_percent_stop_and_points_target_can_be_combined(price, expected):
    rules = StraddleRules(
        stop_loss={"unit": "percent", "value": 10},
        take_profit={"unit": "points", "value": 30},
    )
    calls = {0: (Decimal(60), Decimal(price - 40))}
    puts = {0: (Decimal(40), Decimal(40))}
    assert short_return(0, 120, calls, puts, rules) == expected


def test_one_year_request_and_custom_timed_exit():
    request = StraddleBacktestRequest(
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        entry_time="09:45",
        exit_time="14:30",
    )
    day_start = int(datetime(2026, 11, 17, tzinfo=UTC).timestamp())
    assert list(sessions(day_start, day_start + 86400, request)) == [
        (date(2026, 11, 17), day_start + 4 * 3600 + 15 * 60, day_start + 9 * 3600)
    ]
    year_start = int(datetime(2026, 1, 1, tzinfo=UTC).timestamp())
    year_end = int(datetime(2027, 1, 1, tzinfo=UTC).timestamp())
    assert sum(1 for _ in sessions(year_start, year_end, request)) == 365
    assert StraddleRules().effective_exit.isoformat(timespec="minutes") == "17:30"
    with pytest.raises(ValidationError, match="Exit time must be after entry"):
        StraddleRules(entry_time="10:00", exit_time="09:00")
    with pytest.raises(ValidationError, match="up to 366 days"):
        StraddleBacktestRequest(start_date=date(2026, 1, 1), end_date=date(2027, 1, 3))


def test_early_ist_entry_loads_both_utc_partitions(tmp_path, monkeypatch):
    monkeypatch.setattr(option_archive_services, "ROOT", tmp_path)
    midnight = int(datetime(2026, 11, 17, tzinfo=UTC).timestamp())
    with sqlite3.connect(tmp_path / "coverage.sqlite") as db:
        db.execute("create table windows(symbol, day, start, stop, rows, file)")
        for side in ("C", "P"):
            db.executemany(
                "insert into windows values (?, ?, ?, ?, ?, ?)",
                [
                    (
                        f"{side}-BTC-65000-171126",
                        "2026-11-16",
                        midnight - 3600,
                        midnight,
                        10,
                        f"{side}-before",
                    ),
                    (
                        f"{side}-BTC-65000-171126",
                        "2026-11-17",
                        midnight,
                        midnight + 3600,
                        10,
                        f"{side}-after",
                    ),
                    (
                        f"{side}-BTC-64000-171126",
                        "2026-11-17",
                        midnight,
                        midnight + 3600,
                        10,
                        f"{side}-late",
                    ),
                ],
            )
    assert option_archive_services.same_day_pairs(
        date(2026, 11, 17), midnight - 60, midnight + 60
    ) == {65000: (["C-before", "C-after"], ["P-before", "P-after"])}


@pytest.mark.parametrize("exit_time,exit_day,hour,minute", [
    (None, 18, 17, 30), ("23:15", 17, 23, 15), ("01:00", 18, 1, 0),
])
def test_night_entry_expiry_and_exit(exit_time, exit_day, hour, minute):
    day = date(2026, 11, 17)
    for model in (StraddleBacktestRequest, StraddleSummaryRequest):
        request = model(start_date=day, end_date=day, entry_time="22:00", exit_time=exit_time)
        entry = int(datetime(2026, 11, 17, 22, tzinfo=IST).timestamp())
        end = int(datetime(2026, 11, exit_day, hour, minute, tzinfo=IST).timestamp())
        assert list(sessions(entry, end, request)) == [(date(2026, 11, 18), entry, end)]


@pytest.mark.parametrize(("close", "expected"), [(1700, -250), (500, 250)])
def test_usd_cap_keeps_fill_and_sweep_pnl_consistent(close, expected):
    from app.strategies.btc_atm_straddle import exit_limit_points
    from scripts.sweep_straddle import MINUTES, completed_exits

    limit = exit_limit_points(100, Decimal(25))
    rules = StraddleRules(
        stop_loss={"unit": "points", "value": 500},
        take_profit={"unit": "points", "value": 500},
        max_exit_points=limit,
    )
    calls = {0: (Decimal(550), Decimal(close - 450))}
    puts = {0: (Decimal(450), Decimal(450))}
    trade = short_trade(0, 60, calls, puts, rules)
    assert trade.pnl_points == expected
    assert trade.call_exit_mark == close - 450
    assert trade.put_exit_mark == 450
    closes = [Decimal(close)] + [None] * (MINUTES - 1)
    exits = dict(completed_exits(Decimal(1000), closes, 0, max_exit_points=limit))
    assert exits[1] == exits[MINUTES] == expected


def test_atm_selection_rejects_archive_boundary_gap():
    from app.strategies.btc_atm_straddle import atm_strike

    strikes = [Decimal(61400), Decimal(61800), Decimal(62200)]
    assert atm_strike(strikes, Decimal(62805)) is None
    assert atm_strike(strikes, Decimal(62399)) == 62200
    assert atm_strike(strikes, Decimal(62000)) == 61800
