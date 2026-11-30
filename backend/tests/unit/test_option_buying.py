from __future__ import annotations

from datetime import date, datetime
from unittest.mock import patch

import duckdb
import pytest
from pydantic import ValidationError

from app.schemas.backtest_schemas import OptionBuyingRequest
from app.services.option_buying import run_option_buying_backtest


def test_option_buying_request_defaults_and_validation():
    req = OptionBuyingRequest(start_date=date(2025, 11, 1), end_date=date(2025, 11, 7))
    assert req.weekdays == [0, 1, 2, 3, 4, 5, 6]
    assert req.after_time == "14:30"
    assert req.min_premium_usd == 2.0
    assert req.max_premium_usd == 10.0
    assert req.min_multiplier == 20.0

    with pytest.raises(ValidationError):
        OptionBuyingRequest(
            start_date=date(2025, 11, 7),
            end_date=date(2025, 11, 1),
        )

    with pytest.raises(ValidationError):
        OptionBuyingRequest(
            start_date=date(2025, 11, 1),
            end_date=date(2025, 11, 7),
            min_premium_usd=15.0,
            max_premium_usd=10.0,
        )


def test_option_buying_backtest_detects_20x_winner():
    mem = duckdb.connect(":memory:")
    mem.execute("ATTACH ':memory:' AS trades")
    mem.execute("ATTACH ':memory:' AS candles")
    mem.execute(
        "CREATE TABLE trades.ticks (expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, price DECIMAL(18,8), size DECIMAL(18,8), buyer_role VARCHAR, sequence BIGINT, source_file VARCHAR)"
    )
    mem.execute(
        "CREATE TABLE candles.index_1m (time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE)"
    )
    mem.executemany(
        "INSERT INTO candles.index_1m VALUES (?, ?, ?, ?, ?)",
        [
            (datetime(2025, 11, 2, 9, 30, 0), 109200.0, 109200.0, 109200.0, 109200.0),
            (datetime(2025, 11, 2, 11, 0, 0), 110450.0, 110450.0, 110450.0, 110450.0),
        ],
    )
    # 2025-11-02 (Sunday, weekday=6):
    # Before 14:30 IST (09:00 UTC): 08:30 UTC price=4.0 (should be ignored)
    # At 09:30 UTC (15:00 IST): price=5.0 (entry!)
    # At 11:00 UTC (16:30 IST): price=125.0 (25x peak!)
    # At 11:55 UTC (17:25 IST): price=80.0 (exit)
    mem.executemany(
        "INSERT INTO trades.ticks VALUES (?, ?, ?, ?, 1, 'taker', ?, 'test.csv')",
        [
            (date(2025, 11, 2), "C-BTC-110000-021125", datetime(2025, 11, 2, 8, 30, 0), 4.0, 1),
            (date(2025, 11, 2), "C-BTC-110000-021125", datetime(2025, 11, 2, 9, 30, 0), 5.0, 2),
            (date(2025, 11, 2), "C-BTC-110000-021125", datetime(2025, 11, 2, 11, 0, 0), 125.0, 3),
            (date(2025, 11, 2), "C-BTC-110000-021125", datetime(2025, 11, 2, 11, 55, 0), 80.0, 4),
            # Put that only reaches 3x (should not hit 20x target)
            (date(2025, 11, 2), "P-BTC-108000-021125", datetime(2025, 11, 2, 9, 45, 0), 8.0, 5),
            (date(2025, 11, 2), "P-BTC-108000-021125", datetime(2025, 11, 2, 10, 15, 0), 24.0, 6),
            (date(2025, 11, 2), "P-BTC-108000-021125", datetime(2025, 11, 2, 11, 50, 0), 1.0, 7),
        ],
    )

    with (
        patch("app.services.option_buying.option_ticks.connect", return_value=mem),
        patch("app.services.option_buying.option_ticks.has_deribit", return_value=False),
        patch("app.services.option_buying.option_ticks.has_candles", return_value=True),
    ):
        res = run_option_buying_backtest(
            OptionBuyingRequest(
                start_date=date(2025, 11, 2),
                end_date=date(2025, 11, 2),
                weekdays=[6],
                after_time="14:30",
                min_premium_usd=2.0,
                max_premium_usd=10.0,
                min_multiplier=20.0,
                lot_size=100,
            )
        )

    assert res["summary"]["days_scanned"] == 1
    assert res["summary"]["total_qualifying_contracts"] == 2
    assert res["summary"]["target_hits_count"] == 1
    assert res["summary"]["best_multiple"] == 25.0
    assert res["trades"][0]["symbol"] == "C-BTC-110000-021125"
    assert res["trades"][0]["hit_target"] is True
    assert res["trades"][0]["entry_price_usd"] == 5.0
    assert res["trades"][0]["peak_price_usd"] == 125.0
    assert res["trades"][0]["btc_move_pts"] == 1250.0
    assert "BTC +1,250 pts" in res["trades"][0]["move_reason"]
