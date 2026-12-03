import asyncio
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from itertools import pairwise

import duckdb
import pytest
from pydantic import ValidationError

from app.backtesting import btc_straddle
from app.schemas.backtest_schemas import StraddleBacktestRequest, StraddleSummaryRequest
from app.services import option_ticks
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


def test_imbalance_replays_same_tick_atm_and_rearms_after_premiums_rebalance(monkeypatch):
    day = date(2026, 10, 2)
    start = datetime.combine(day, time(10), IST)
    first_utc = start.astimezone(UTC).replace(tzinfo=None)
    rules = StraddleRules(
        entry_time=time(10), exit_time=time(10, 6),
        stop_loss={"unit": "points", "value": 1000},
        take_profit={"unit": "points", "value": 1000},
    )
    store = duckdb.connect()
    store.execute("""CREATE TABLE ticks(
        expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, price DECIMAL(18,8), sequence BIGINT
    )""")
    store.execute("CREATE TABLE source_files(first_trade TIMESTAMP, last_trade TIMESTAMP)")
    store.execute("INSERT INTO source_files VALUES (?, ?)", [first_utc, first_utc + timedelta(minutes=7)])
    ticks = [
        (0, "C", 100, 10), (0, "P", 100, 10),
        (0, "C", 110, 1), (0, "P", 110, 11),
        (1, "C", 100, 30), (1, "C", 110, 7), (1, "P", 110, 8),
        (2, "C", 110, 24), (3, "C", 110, 25), (4, "C", 110, 15),
        (5, "C", 110, 24), (6, "C", 110, 25),
    ]
    store.executemany(
        "INSERT INTO ticks VALUES (?, ?, ?, ?, ?)",
        [
            (day, f"{side}-BTC-{strike}-021026", first_utc + timedelta(minutes=minute), price, i)
            for i, (minute, side, strike, price) in enumerate(ticks)
        ],
    )
    monkeypatch.setattr(option_ticks, "connect", lambda _: store)
    result = asyncio.run(btc_straddle.summarize_inr(
        day, day, time(10), rules, 100, rebalance_on_imbalance=True,
    ))
    trades = result["trades"]
    assert result["traded_sessions"] == result["requested_sessions"] == 1
    assert result["premium_imbalance_exits"] == result["reentries"] == 3
    assert [trade["strike"] for trade in trades] == ["100", "110", "110", "110"]
    assert [trade["ce"]["exit_ist"][11:16] for trade in trades] == ["10:01", "10:02", "10:05", "10:06"]
    for original, reopened in pairwise(trades):
        assert original["ce"]["exit_ist"] == reopened["ce"]["entry_ist"]
    assert trades[-1]["exit_reason"] == "scheduled_exit"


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

    async def replay(*args, weekdays, excluded_dates, rebalance_on_imbalance, cutoff):
        assert weekdays == {1, 6}
        assert not excluded_dates
        assert not rebalance_on_imbalance
        assert cutoff.tzinfo is None
        first = datetime(2026, 11, 15, 23, 58, tzinfo=IST)
        last = datetime(2026, 11, 17, 23, 58, tzinfo=IST)
        yield first, None, from_marks(first, [70, 120, 80])
        yield last, None, from_marks(last, [85, 155])

    monkeypatch.setattr(btc_straddle, "replay_sessions", replay)
    result = asyncio.run(
        btc_straddle.summarize_inr(
            date(2026, 11, 15),
            date(2026, 11, 17),
            time(23, 58),
            StraddleRules(),
            100,
            weekdays={1, 6},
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
        "requested_sessions": 2,
        "weekdays": "1,6",
        "initial_capital_usd": "100.00",
        "ending_equity_usd": "96.50",
        "capital_return_pct": "-3.50",
        "average_strike": "65000.00",
        "average_spot_at_entry_usd": "65000.00",
        "average_holding_minutes": "2.50",
        "stop_loss_exits": 1,
        "take_profit_exits": 0,
        "scheduled_exits": 1,
        "sharpe_ratio": -6.3,
        "max_consecutive_wins": 1,
        "max_consecutive_losses": 1,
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

    store = duckdb.connect()
    store.execute(
        "CREATE TABLE source_files(first_trade TIMESTAMP, last_trade TIMESTAMP)"
    )
    monkeypatch.setattr(option_ticks, "connect", lambda _: store)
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


def test_tick_replay_selects_strike_without_future_trades_and_exits_at_tick():
    entry = datetime(2026, 10, 1, 23, 55, tzinfo=UTC)
    scheduled = entry + timedelta(minutes=10)
    tick = entry + timedelta(minutes=5, microseconds=500_000)
    expiry_day = date(2026, 10, 2)
    market = {
        "C-BTC-64900-021026": (60, 30),
        "P-BTC-64900-021026": (40, 20),
        "C-BTC-65000-021026": (20, 500),
        "P-BTC-65000-021026": (80, 5),
    }

    with duckdb.connect() as store:
        store.execute(
            """CREATE TABLE ticks(expiry DATE, symbol VARCHAR, traded_at TIMESTAMP,
               price DECIMAL(18,8), sequence BIGINT)"""
        )
        store.executemany(
            "INSERT INTO ticks VALUES (?, ?, ?, ?, ?)",
            [
                (expiry_day, symbol, moment.replace(tzinfo=None), price, index)
                for index, (symbol, values) in enumerate(market.items())
                for moment, price in zip((entry, tick), values)
            ],
        )
        trade = asyncio.run(
            btc_straddle.find_trade(
                expiry_day,
                entry.timestamp(),
                scheduled.timestamp(),
                StraddleRules(),
                store=store,
                data_end=scheduled.replace(tzinfo=None),
            )
        )
    assert trade.strike == 64900
    assert trade.spot == 64930
    assert trade.premium_trade.reason == "take_profit"
    assert trade.premium_trade.exit_at == tick.timestamp()
    assert trade.premium_trade.pnl_points == 50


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
    assert all(
        datetime.fromtimestamp(entry, IST).weekday() == 0
        for _, entry, _ in sessions(year_start, year_end, request, weekdays={0})
    )
    assert StraddleRules().effective_exit.isoformat(timespec="minutes") == "17:30"
    with pytest.raises(ValidationError, match="Exit time must be after entry"):
        StraddleRules(entry_time="10:00", exit_time="09:00")


@pytest.mark.parametrize("model", [StraddleBacktestRequest, StraddleSummaryRequest])
def test_straddle_date_range_allows_multiple_years(model):
    first, last = date(2024, 1, 1), date(2026, 12, 31)
    request = model(start_date=first, end_date=last)
    assert (request.start_date, request.end_date) == (first, last)
    with pytest.raises(ValidationError, match="End date must be on or after"):
        model(start_date=last, end_date=first)


def test_independent_combined_exit_units():
    day = date(2026, 11, 17)
    request = StraddleSummaryRequest(
        start_date=day,
        end_date=day,
        lot_size=100,
        stop_loss={"unit": "usd", "value": "25"},
        take_profit={"unit": "points", "value": "500"},
    )
    assert request.stop_loss.to_premium_threshold(request.lot_size).value == Decimal(250)
    assert request.take_profit.to_premium_threshold(request.lot_size).value == Decimal(500)
    with pytest.raises(ValidationError, match="Enter both combined exits"):
        StraddleSummaryRequest(
            start_date=day, end_date=day, stop_loss={"unit": "usd", "value": "25"}
        )


@pytest.mark.parametrize("lots,expected_inr", [(1, "25.50"), (50, "1275"), (100, "2550")])
def test_combined_points_and_percentage_use_entry_premium(lots, expected_inr):
    from app.backtesting.btc_straddle import INR_PER_USD
    from app.strategies.btc_atm_straddle import BTC_PER_LOT

    day = date(2026, 11, 17)
    request = StraddleSummaryRequest(
        start_date=day,
        end_date=day,
        lot_size=lots,
        stop_loss={"unit": "points", "value": "300"},
        take_profit={"unit": "percent", "value": "30"},
    )
    stop = request.stop_loss.to_premium_threshold(lots)
    target = request.take_profit.to_premium_threshold(lots)
    assert stop.premium_change(Decimal(800)) * lots * BTC_PER_LOT * INR_PER_USD == Decimal(expected_inr)
    assert target.premium_change(Decimal(800)) == 240
    assert target.premium_change(Decimal(1000)) == 300

    with pytest.raises(ValidationError, match="Take profit cannot exceed 100%"):
        StraddleSummaryRequest(
            start_date=day,
            end_date=day,
            stop_loss={"unit": "points", "value": "300"},
            take_profit={"unit": "percent", "value": "101"},
        )


def test_tick_prices_require_a_recent_trade_for_both_legs():
    now = datetime(2026, 10, 2)
    call, put = "C-BTC-65000-021026", "P-BTC-65000-021026"
    latest = {
        call: (now, Decimal(100)),
        put: (now - timedelta(minutes=16), Decimal(100)),
    }
    assert option_ticks.select_pair(latest, now) is None
    latest[put] = (now - timedelta(minutes=1), Decimal(100))
    assert option_ticks.select_pair(latest, now)[1] == 65000


@pytest.mark.parametrize(
    "exit_time,exit_day,hour,minute",
    [
        (None, 18, 17, 30),
        ("23:15", 17, 23, 15),
        ("01:00", 18, 1, 0),
    ],
)
def test_night_entry_expiry_and_exit(exit_time, exit_day, hour, minute):
    day = date(2026, 11, 17)
    for model in (StraddleBacktestRequest, StraddleSummaryRequest):
        request = model(
            start_date=day, end_date=day, entry_time="22:00", exit_time=exit_time
        )
        entry = int(datetime(2026, 11, 17, 22, tzinfo=IST).timestamp())
        end = int(datetime(2026, 11, exit_day, hour, minute, tzinfo=IST).timestamp())
        assert list(sessions(entry, end, request)) == [(date(2026, 11, 18), entry, end)]


@pytest.mark.parametrize(("close", "expected"), [(1700, -250), (500, 250)])
def test_usd_cap_keeps_fill_and_sweep_pnl_consistent(close, expected):
    from app.strategies.btc_atm_straddle import exit_limit_points
    from scripts.sweep_straddle import tick_exits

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
    start = datetime(2026, 10, 1)
    tick = start + timedelta(seconds=20)
    opening = (
        ("C-BTC-65000-011026", Decimal(550), start),
        ("P-BTC-65000-011026", Decimal(450), start),
    )
    exits = {start + timedelta(minutes=offset): offset for offset in (1, 2)}
    assert dict(
        tick_exits(
            opening,
            [(tick, opening[0][0], Decimal(close - 450))],
            exits,
            Decimal(500),
            Decimal(500),
            limit,
            tick,
        )
    ) == {1: expected, 2: expected}


def test_atm_selection_rejects_archive_boundary_gap():
    from app.strategies.btc_atm_straddle import atm_strike

    strikes = [Decimal(61400), Decimal(61800), Decimal(62200)]
    assert atm_strike(strikes, Decimal(62805)) is None
    assert atm_strike(strikes, Decimal(62399)) == 62200
    assert atm_strike(strikes, Decimal(62000)) == 61800


def test_straddle_percent_of_sl_breakeven_and_trailing():
    from app.strategies.btc_atm_straddle import PremiumThreshold, trades_at_exits

    t0 = datetime(2026, 11, 15, 16, 0, tzinfo=UTC)
    rules = StraddleRules(
        stop_loss=PremiumThreshold(unit="percent", value=Decimal(50)),   # SL = 500 pts
        take_profit=PremiumThreshold(unit="percent", value=Decimal(80)), # TP = 800 pts
        breakeven_enabled=True,
        breakeven_activation_pct_of_sl=Decimal(20),  # 20% of 500 = +100 pts
        breakeven_buffer_points=Decimal(10),
        trailing_sl_enabled=True,
        trailing_activation_pct_of_sl=Decimal(40),   # 40% of 500 = +200 pts
        trailing_offset_pct_of_sl=Decimal(10),       # 10% of 500 = 50 pts trail
    )
    quotes = [
        (t0 + timedelta(minutes=1), Decimal(400), Decimal(400)),  # +200 pts -> peak=200, floor=150
        (t0 + timedelta(minutes=2), Decimal(430), Decimal(430)),  # +140 pts <= 150 -> trailing_stop_loss
    ]
    res = list(
        trades_at_exits(
            Decimal(500),
            Decimal(500),
            [t0 + timedelta(minutes=5)],
            quotes,
            rules,
        )
    )
    assert len(res) == 1
    assert res[0].reason == "trailing_stop_loss"
    assert res[0].call_exit + res[0].put_exit == Decimal(850)


def test_timeline_recorder_samples_every_3_minutes_and_captures_exit():
    from app.backtesting.btc_straddle import _TimelineRecorder
    from app.strategies.btc_atm_straddle import (
        IST,
        PremiumThreshold,
        short_trade_on_quotes,
    )

    entry_dt = datetime(2026, 11, 15, 21, 30, tzinfo=IST)
    t0 = entry_dt.timestamp()
    rules = StraddleRules(
        stop_loss=PremiumThreshold(unit="percent", value=Decimal(50)),
        take_profit=PremiumThreshold(unit="percent", value=Decimal(80)),
        trailing_sl_enabled=True,
        trailing_activation_pct_of_sl=Decimal(40),  # +200 pts
        trailing_offset_pct_of_sl=Decimal(10),      # 50 pts trail
    )
    recorder = _TimelineRecorder(
        start_ts=t0,
        strike=Decimal(90000),
        spot_lookup=lambda _ts: Decimal(90000),
        inr_per_point=Decimal("8.5"),
        fee_bps=Decimal(0),
        slippage_points=Decimal(0),
        interval_seconds=180,
    )
    quotes = [
        (t0 + 60, Decimal(480), Decimal(480)),    # +40 pts (+1m) -> carried into +3m
        (t0 + 240, Decimal(400), Decimal(400)),   # +200 pts (+4m) -> trailing active, carried into +6m
        (t0 + 420, Decimal(430), Decimal(430)),   # +140 pts (+7m) -> trailing_stop_loss triggers
    ]
    trade = short_trade_on_quotes(
        Decimal(500),
        Decimal(500),
        t0 + 900,
        quotes,
        rules,
        on_quote=recorder,
    )
    assert trade is not None
    assert trade.reason == "trailing_stop_loss"
    # Expected timestamps: 21:30 (entry), 21:33 (+3m), 21:36 (+6m), 21:37 (+7m exit)
    assert [row["time_ist"][11:16] for row in recorder.rows] == ["21:30", "21:33", "21:36", "21:37"]
    assert [row["status"] for row in recorder.rows] == ["entry", "open", "trailing", "trailing_stop_loss"]
    assert recorder.rows[2]["locked_floor_inr"] == "1275.00"
    assert recorder.rows[3]["combined_price"] == "850"
    assert recorder.rows[3]["sl_spot"] == "90000"
    assert Decimal(recorder.rows[3]["commission_inr"]) > 0


def test_step_trailing_sl_reduces_sl_at_20pct_intervals():
    from app.backtesting.btc_straddle import _TimelineRecorder
    from app.strategies.btc_atm_straddle import (
        IST,
        PremiumThreshold,
        short_trade_on_quotes,
    )

    # User example: CE=200, PE=300 (credit=500), SL=50% (-250), TP=50% (+250).
    # Activate at 20% of TP (+50), reduce SL by 20% every 20% TP interval:
    # +50 -> -200 (80% SL, 700), +100 -> -150 (60% SL, 650), +150 -> -100 (40% SL, 600).
    entry_dt = datetime(2026, 11, 15, 21, 30, tzinfo=IST)
    t0 = entry_dt.timestamp()
    rules = StraddleRules(
        stop_loss=PremiumThreshold(unit="percent", value=Decimal(50)),
        take_profit=PremiumThreshold(unit="percent", value=Decimal(50)),
        trailing_sl_enabled=True,
        trailing_activation_pct_of_tp=Decimal(20),
        trailing_step_reduce_pct_of_sl=Decimal(20),
        trailing_step_interval_pct_of_tp=Decimal(20),
    )
    recorder = _TimelineRecorder(
        start_ts=t0,
        strike=Decimal(90000),
        spot_lookup=lambda _ts: Decimal(90000),
        inr_per_point=Decimal("8.5"),
        fee_bps=Decimal("1.5"),
        slippage_points=Decimal(0),
        interval_seconds=180,
    )
    quotes = [
        (t0 + 60, Decimal(190), Decimal(280)),   # 470 (+30 < +50) -> still 100% SL (750)
        (t0 + 180, Decimal(180), Decimal(270)),  # 450 (+50 = 20% TP) -> Step 1: SL 80% (700)
        (t0 + 360, Decimal(140), Decimal(210)),  # 350 (+150 = 60% TP) -> Step 3: SL 40% (600)
        (t0 + 480, Decimal(260), Decimal(350)),  # 610 (-110 <= -100 floor) -> Trailing SL at 600
    ]
    trade = short_trade_on_quotes(
        Decimal(200),
        Decimal(300),
        t0 + 900,
        quotes,
        rules,
        spot=Decimal(90000),
        on_quote=recorder,
    )
    assert trade is not None
    assert trade.reason == "trailing_stop_loss"
    assert trade.call_exit + trade.put_exit == Decimal(600)
    assert [row["sl_premium"] for row in recorder.rows] == ["750.00", "700.00", "600.00", "600.00"]
    assert [row["sl_remaining_pct"] for row in recorder.rows] == ["100.0", "80.0", "40.0", "40.0"]
    assert [row["trail_step"] for row in recorder.rows] == [0, 1, 3, 3]
