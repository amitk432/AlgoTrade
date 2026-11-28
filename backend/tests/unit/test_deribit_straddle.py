import csv
from collections import Counter
from datetime import UTC, date, datetime, time
from decimal import Decimal

import duckdb

from scripts.deribit_straddle import import_archive, replay


def test_deribit_replay_uses_btc_premiums_and_stops_at_stale_leg(tmp_path):
    source = tmp_path / "csvs"
    source.mkdir()
    archive = tmp_path / "deribit.duckdb"
    sequences = Counter()
    with (source / "btc_options_2025-01.csv").open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(
            [
                "timestamp",
                "trade_id",
                "trade_seq",
                "instrument_name",
                "price",
                "index_price",
                "amount",
                "direction",
                "block_trade_id",
                "block_rfq_id",
                "combo_trade_id",
                "combo_id",
            ]
        )

        def tick(day, hour, minute, side, price, *, block=""):
            symbol = f"BTC-{day}JAN25-60000-{side}"
            sequences[symbol] += 1
            timestamp = datetime(2025, 1, day, hour, minute, tzinfo=UTC)
            writer.writerow(
                [
                    int(timestamp.timestamp() * 1000),
                    sequences.total(),
                    sequences[symbol],
                    symbol,
                    price,
                    60000,
                    1,
                    "buy",
                    block,
                    "",
                    "",
                    "",
                ]
            )

        for day in (1, 2):
            for side in ("C", "P"):
                tick(day, 4, 10, side, "0.010")
                tick(day, 4, 25, side, "0.010")
            for minute in (35, 45, 55):
                tick(day, 4, minute, "C", "0.008")
                tick(day, 4, minute, "P", "0.008", block="1" if day == 2 else "")
            for side in ("C", "P"):
                tick(day, 5, 0, side, "0.008")
        tick(2, 8, 0, "C", "0.008")

    audit = import_archive(source, archive)
    assert audit["missing_internal_instrument_sequences"] == 0
    assert audit["block_or_combo_trades_excluded_from_replay"] == 3
    assert audit["at_or_after_expiry_trades_excluded_from_replay"] == 1
    with duckdb.connect(str(archive), read_only=True) as db:
        result = replay(
            db, date(2025, 1, 1), date(2025, 1, 2), time(10), time(10, 30), 50, 50
        )

    assert result["requested_sessions"] == 2
    assert result["completed_sessions"] == 1
    assert result["exit_reasons"] == {"scheduled_exit": 1}
    assert result["gross_pnl_btc"] == Decimal("0.004")
    assert result["skipped_by_reason"] == {"stale_leg_before_exit": 1}
