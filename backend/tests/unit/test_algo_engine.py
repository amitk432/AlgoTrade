from json import dumps
from types import SimpleNamespace

import pytest

from app.services.algo_engine import _build_paper_positions, evaluate_trailing_stop_loss


def test_trailing_sl_tracks_peak_and_triggers_on_pullback():
    # Before activation (+15), does not set floor
    res1 = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=50.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=None,
        current_pnl_usd=12.0,
    )
    assert res1["action"] == "hold"
    assert res1["peak_pnl_usd"] == 12.0
    assert res1["floor_pnl_usd"] is None

    # Reaches +30 -> floor becomes +20
    res2 = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=50.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=res1["peak_pnl_usd"],
        current_pnl_usd=30.0,
    )
    assert res2["action"] == "hold"
    assert res2["peak_pnl_usd"] == 30.0
    assert res2["floor_pnl_usd"] == 20.0

    # Pulls back to +19.5 -> triggers close_trailing_sl
    res3 = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=50.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=res2["peak_pnl_usd"],
        current_pnl_usd=19.5,
    )
    assert res3["action"] == "close_trailing_sl"
    assert res3["floor_pnl_usd"] == 20.0


def test_hard_sl_and_take_profit_triggers():
    sl = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=50.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=5.0,
        current_pnl_usd=-50.0,
    )
    assert sl["action"] == "close_sl"

    tp = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=50.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=45.0,
        current_pnl_usd=60.0,
    )
    assert tp["action"] == "close_tp"


def test_build_paper_positions_calculates_live_mtm_pnl():
    cycle = SimpleNamespace(
        call_symbol="C-BTC-60000-311230",
        put_symbol="P-BTC-60000-311230",
        lots_per_leg=100,
        entry_combined_premium_usd=1000.0,
        orders_json=dumps([
            {"action": "ENTRY", "leg": "CALL", "symbol": "C-BTC-60000-311230", "size": 100, "price": 520.0},
            {"action": "ENTRY", "leg": "PUT", "symbol": "P-BTC-60000-311230", "size": 100, "price": 480.0},
        ]),
    )
    tickers = {
        "C-BTC-60000-311230": {"symbol": "C-BTC-60000-311230", "product_id": 1, "mark_price": 400.0, "contract_value": "0.001", "contract_type": "call_options"},
        "P-BTC-60000-311230": {"symbol": "P-BTC-60000-311230", "product_id": 2, "mark_price": 450.0, "contract_value": "0.001", "contract_type": "put_options"},
    }
    positions, expired = _build_paper_positions(cycle, tickers)
    assert len(positions) == 2
    assert expired is False
    total_pnl = round(sum(p["unrealized_pnl_usd"] for p in positions), 2)
    # Short 100 lots * 0.001 = 0.1 BTC per leg: CE +$12.00 + PE +$3.00 = +$15.00
    assert total_pnl == 15.0


def test_paper_positions_value_short_exit_at_best_ask():
    """Paper exit fills are recorded at exit_price (best ask for shorts), the same price P&L uses."""
    cycle = SimpleNamespace(
        call_symbol="C-BTC-60000-311230", put_symbol="P-BTC-60000-311230", lots_per_leg=100,
        entry_combined_premium_usd=1000.0,
        orders_json=dumps([
            {"action": "ENTRY", "leg": "CALL", "symbol": "C-BTC-60000-311230", "size": 100, "price": 520.0},
            {"action": "ENTRY", "leg": "PUT", "symbol": "P-BTC-60000-311230", "size": 100, "price": 480.0},
        ]),
    )
    tickers = {
        "C-BTC-60000-311230": {"symbol": "C-BTC-60000-311230", "product_id": 1, "mark_price": 400.0,
                               "quotes": {"best_bid": "390", "best_ask": "410"}, "contract_value": "0.001",
                               "contract_type": "call_options"},
        "P-BTC-60000-311230": {"symbol": "P-BTC-60000-311230", "product_id": 2, "mark_price": 450.0,
                               "contract_value": "0.001", "contract_type": "put_options"},
    }
    positions, _ = _build_paper_positions(cycle, tickers)
    call = next(p for p in positions if p["symbol"].startswith("C-"))
    assert call["exit_price"] == 410.0 and call["mark_price"] == 400.0
    assert call["unrealized_pnl_usd"] == round((520.0 - 410.0) * 0.1, 4)


def test_live_algo_only_manages_its_own_cycle_legs():
    from app.services.algo_engine import _cycle_positions

    account_positions = [
        {"symbol": "C-BTC-60000-041226", "unrealized_pnl_usd": 5.0},
        {"symbol": "P-BTC-60000-041226", "unrealized_pnl_usd": -2.0},
        {"symbol": "C-BTC-70000-051226", "unrealized_pnl_usd": -400.0},  # manual trade
    ]
    cycle = SimpleNamespace(call_symbol="C-BTC-60000-041226", put_symbol="P-BTC-60000-041226")
    mine = _cycle_positions(cycle, account_positions)
    assert [p["symbol"] for p in mine] == ["C-BTC-60000-041226", "P-BTC-60000-041226"]
    # No open cycle -> unrelated positions must not block entry or be closed
    assert _cycle_positions(None, account_positions) == []


def test_failed_entry_unwinds_filled_and_ambiguous_legs_only():
    from app.services.algo_engine import _legs_to_unwind

    call = {"symbol": "C-BTC-60000-041226", "product_id": 1}
    put = {"symbol": "P-BTC-60000-041226", "product_id": 2}
    rejected = RuntimeError("insufficient margin")

    # Call filled, put rejected and absent on exchange -> flatten call only
    legs = _legs_to_unwind([(call, {"id": 9, "size": 100, "unfilled_size": 0}), (put, rejected)], 100, [], [])
    assert [(leg["symbol"], leg["size"]) for leg in legs] == [("C-BTC-60000-041226", -100)]

    # Put "failed" (timeout) but exchange shows it filled; manual extra lots on it are left alone
    live = [{"symbol": "P-BTC-60000-041226", "size": -250}]
    before = [{"symbol": put["symbol"], "size": -150}]
    legs = _legs_to_unwind([(call, {"id": 9, "size": 100, "unfilled_size": 0}), (put, TimeoutError())], 100, live, before)
    assert [(leg["symbol"], leg["abs_size"]) for leg in legs] == [("C-BTC-60000-041226", 100), ("P-BTC-60000-041226", 100)]

    # Both rejected, nothing on exchange -> nothing to close
    assert _legs_to_unwind([(call, rejected), (put, rejected)], 100, [], []) == []


def test_atm_straddle_never_mixes_expiries():
    from datetime import UTC, datetime

    from app.services.algo_engine import _pick_atm_straddle

    def t(sym, mark):
        return {"symbol": sym, "strike_price": sym.split("-")[2], "product_id": hash(sym) % 1000 + 1, "mark_price": mark}

    tickers = [
        t("C-BTC-100000-041226", 300), t("P-BTC-100000-041226", 280),  # today, settles 12:00 UTC
        t("C-BTC-100000-051226", 900), t("P-BTC-100000-051226", 850),  # tomorrow (Sat)
        t("P-BTC-100000-111226", 2500),  # Fri weekly put only -> no pair
        t("C-BTC-100000-181226", 4000), t("P-BTC-100000-181226", 3900),  # next Fri weekly pair
        t("C-BTC-100000-251226", 6000),  # a later call listed last used to win the strike slot
    ]
    morning = datetime(2026, 12, 4, 6, 0, tzinfo=UTC)
    call, put, combined = _pick_atm_straddle(tickers, 100_100, "daily", morning)
    assert (call["symbol"], put["symbol"], combined) == ("C-BTC-100000-041226", "P-BTC-100000-041226", 580)
    # 5 min before settlement today -> roll to the next expiry instead of selling a dying option
    call, put, _ = _pick_atm_straddle(tickers, 100_100, "daily", datetime(2026, 12, 4, 11, 55, tzinfo=UTC))
    assert call["symbol"].endswith("051226") and put["symbol"].endswith("051226")
    assert _pick_atm_straddle(tickers, 100_100, "next_day", morning)[0]["symbol"].endswith("051226")
    # weekly = nearest Friday expiry; 4 Dec 2026 is a Friday
    assert _pick_atm_straddle(tickers, 100_100, "weekly", morning)[0]["symbol"].endswith("041226")
    # after today's cutoff the next Friday (11 Dec) has only a put -> None, never a mixed pair
    assert _pick_atm_straddle(tickers, 100_100, "weekly", datetime(2026, 12, 4, 11, 55, tzinfo=UTC)) is None


def test_entry_logged_at_fill_not_mark():
    from app.services.algo_engine import _sell_fill_price

    ticker = {"mark_price": "520", "quotes": {"best_bid": "505", "best_ask": "535"}}
    # live: Delta's average fill wins
    assert _sell_fill_price(ticker, {"average_fill_price": "498.5"}) == 498.5
    # paper / fill missing: a market sell gets the bid, not the mark
    assert _sell_fill_price(ticker) == 505
    assert _sell_fill_price(ticker, {"average_fill_price": None}) == 505
    # no book: mark is the only price left
    assert _sell_fill_price({"mark_price": "520"}) == 520


def test_client_order_ids_fit_delta_and_exits_never_repeat():
    import asyncio

    from app.services.portfolio_services import (
        client_order_id,
        close_all_active_positions,
    )

    assert client_order_id("dr123456-e", 98765) == "dr123456-e-98765"
    retry_a = client_order_id("dr123456-x", 98765, unique=True)
    assert len(retry_a) <= 32 and retry_a.startswith("dr123456-x-98765-")

    sent = []

    class Client:
        async def place_order(self, body):
            sent.append(body)
            return {"id": len(sent), **body}

    pos = [{"product_id": 7, "symbol": "C-BTC-1-1", "size": -100}]
    asyncio.run(close_all_active_positions(Client(), pos, tag="dr9-x"))
    asyncio.run(close_all_active_positions(Client(), pos))
    assert sent[0]["client_order_id"].startswith("dr9-x-7-") and sent[0]["reduce_only"] is True
    assert "client_order_id" not in sent[1]  # untagged callers (protection) unchanged


def test_orphaned_live_cycle_only_after_grace_and_successful_fetch():
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace

    from app.services.algo_engine import _is_orphaned_live_cycle

    now = datetime(2026, 12, 4, 12, tzinfo=UTC)
    old = SimpleNamespace(status="open", entry_time_utc=now - timedelta(minutes=5))
    fresh = SimpleNamespace(status="open", entry_time_utc=now - timedelta(seconds=30))
    naive = SimpleNamespace(status="open", entry_time_utc=(now - timedelta(minutes=5)).replace(tzinfo=None))
    client = object()
    assert _is_orphaned_live_cycle(old, "live", client, now)
    assert _is_orphaned_live_cycle(naive, "live", client, now)
    assert not _is_orphaned_live_cycle(fresh, "live", client, now)  # fills may not be visible yet
    assert not _is_orphaned_live_cycle(old, "live", None, now)  # no client -> positions never fetched
    assert not _is_orphaned_live_cycle(old, "paper", client, now)
    assert not _is_orphaned_live_cycle(SimpleNamespace(status="paper", entry_time_utc=old.entry_time_utc), "live", client, now)
    assert not _is_orphaned_live_cycle(None, "live", client, now)


def test_tagged_exit_rejected_is_resent_untagged():
    import asyncio

    from fastapi import HTTPException

    from app.services.portfolio_services import close_all_active_positions

    sent = []

    class Client:
        async def place_order(self, body):
            sent.append(body)
            if "client_order_id" in body:
                raise HTTPException(status_code=400, detail="invalid client_order_id")
            return {"id": 1}

    closed = asyncio.run(close_all_active_positions(Client(), [{"product_id": 7, "symbol": "C", "size": -100}], tag="dr9-x"))
    assert len(closed) == 1 and len(sent) == 2 and "client_order_id" not in sent[1]


def test_market_bid_depth_counts_all_valid_prices():
    from app.services.algo_engine import _bid_depth

    assert _bid_depth({"buy": [{"price": "56.80", "size": 20}, {"price": "40", "size": 300},
                              {"price": "0", "size": 500}, {"price": "50", "size": -9}]}) == 320
    assert _bid_depth(None) == 0


def test_partial_ioc_fill_is_a_failed_entry_unwound_by_filled_size():
    from app.services.algo_engine import _filled_lots, _legs_to_unwind

    call = {"symbol": "C-BTC-60000-041226", "product_id": 1}
    put = {"symbol": "P-BTC-60000-041226", "product_id": 2}
    full = {"id": 1, "size": 100, "unfilled_size": 0}
    partial = {"id": 2, "size": 100, "unfilled_size": 60}
    none = {"id": 3, "size": 100, "unfilled_size": 100, "state": "cancelled"}
    assert (_filled_lots(full, 100), _filled_lots(partial, 100), _filled_lots(none, 100)) == (100, 40, 0)
    legs = _legs_to_unwind([(call, full), (put, partial)], 100, [], [])
    assert [(leg["symbol"], leg["abs_size"]) for leg in legs] == [(call["symbol"], 100), (put["symbol"], 40)]
    assert _legs_to_unwind([(call, none), (put, none)], 100, [], []) == []


def test_delta_acknowledgement_does_not_imply_an_entry_fill():
    from app.services.algo_engine import _filled_lots, _leg_outcome, _legs_to_unwind

    call = {"symbol": "C-XAUT-3690-121226", "product_id": 1}
    existing = [{"symbol": call["symbol"], "size": -50}]
    payloads = [
        None, {"success": True}, {"id": 10}, {"id": 10, "size": 100},
        {"size": 100, "unfilled_size": "bad"}, {"size": 100, "unfilled_size": -1},
        {"size": 100, "unfilled_size": 110}, {"unfilled_size": 0},
    ]
    for payload in payloads:
        assert _filled_lots(payload, 100) is None
        assert _leg_outcome(payload, 100) == "fill unverified"
    assert _legs_to_unwind([(call, {"id": 10})], 100, existing, existing) == []
    assert _filled_lots({"size": "100", "state": "closed"}, 100) == 100


def test_independent_option_legs_use_same_expiry():
    from datetime import UTC, datetime

    from app.services.algo_engine import _pick_atm_straddle

    tickers = [
        {"symbol": f"{side}-BTC-{strike}-041226", "strike_price": strike,
         "product_id": i + 1, "mark_price": 10}
        for i, (side, strike) in enumerate(
            (side, strike) for side in ("C", "P") for strike in (99000, 100000, 101000)
        )
    ]
    now = datetime(2026, 12, 4, 6, tzinfo=UTC)
    for mode, expected in (("atm", (100000, 100000)), ("otm", (101000, 99000)), ("itm", (99000, 101000))):
        call, put, _ = _pick_atm_straddle(tickers, 100000, now_utc=now, call_moneyness=mode, put_moneyness=mode)
        assert (call["strike_price"], put["strike_price"]) == expected
    assert _pick_atm_straddle(tickers[:2], 100000, now_utc=now, call_moneyness="otm") is None


def test_extended_moneyness_offsets_for_call_and_put():
    from datetime import UTC, datetime

    import pytest
    from pydantic import ValidationError

    from app.schemas.algo_schemas import AlgoStrategyPayload
    from app.services.algo_engine import _pick_atm_straddle
    from app.services.option_moneyness import format_moneyness, validate_moneyness

    strikes = [94000, 95000, 96000, 97000, 98000, 99000, 100000, 101000, 102000, 103000, 104000, 105000, 106000]
    tickers = [
        {"symbol": f"{side}-BTC-{strike}-041226", "strike_price": strike, "product_id": i + 1, "mark_price": 10}
        for i, (side, strike) in enumerate((side, s) for side in ("C", "P") for s in strikes)
    ]
    now = datetime(2026, 12, 4, 6, tzinfo=UTC)

    # ATM+1..+5 and ATM-1..-5 move identically along the strike ladder for both legs
    for step in range(1, 6):
        c, p, _ = _pick_atm_straddle(tickers, 100000, now_utc=now, call_moneyness=f"atm+{step}", put_moneyness=f"atm+{step}")
        assert (c["strike_price"], p["strike_price"]) == (100000 + step * 1000, 100000 + step * 1000)

        c, p, _ = _pick_atm_straddle(tickers, 100000, now_utc=now, call_moneyness=f"atm-{step}", put_moneyness=f"atm-{step}")
        assert (c["strike_price"], p["strike_price"]) == (100000 - step * 1000, 100000 - step * 1000)

        # OTM+N: Call goes UP, Put goes DOWN
        c, p, _ = _pick_atm_straddle(tickers, 100000, now_utc=now, call_moneyness=f"otm+{step}", put_moneyness=f"otm+{step}")
        assert (c["strike_price"], p["strike_price"]) == (100000 + step * 1000, 100000 - step * 1000)

        # ITM+N: Call goes DOWN, Put goes UP
        c, p, _ = _pick_atm_straddle(tickers, 100000, now_utc=now, call_moneyness=f"itm+{step}", put_moneyness=f"itm+{step}")
        assert (c["strike_price"], p["strike_price"]) == (100000 - step * 1000, 100000 + step * 1000)

    # Asymmetric leg selection + off-center spot (ATM still 100000)
    c, p, _ = _pick_atm_straddle(tickers, 100400, now_utc=now, call_moneyness="atm+2", put_moneyness="otm+3")
    assert (c["strike_price"], p["strike_price"]) == (102000, 97000)

    # Out-of-range offset returns None cleanly
    short_tickers = [t for t in tickers if 99000 <= t["strike_price"] <= 101000]
    assert _pick_atm_straddle(short_tickers, 100000, now_utc=now, call_moneyness="atm+2") is None
    assert _pick_atm_straddle(short_tickers, 100000, now_utc=now, put_moneyness="otm+2") is None

    # Formatting & schema validation
    assert format_moneyness("otm") == "OTM+1"
    assert format_moneyness("itm") == "ITM+1"
    assert format_moneyness("atm-3") == "ATM-3"
    assert validate_moneyness("ATM+5") == "atm+5"
    assert validate_moneyness("ATM+0") == "atm"
    assert validate_moneyness("atm-0") == "atm"
    p = AlgoStrategyPayload(name="Strangle", call_moneyness="otm+3", put_moneyness="itm+2")
    assert (p.call_moneyness, p.put_moneyness) == ("otm+3", "itm+2")
    assert p.trailing_sl_enabled is False
    assert p.normalize_lots_enabled is False

    for bad in ("atm+6", "otm+6", "otm+0", "itm+0", "itm-1", "otm-2", "deep_otm"):
        with pytest.raises(ValidationError):
            AlgoStrategyPayload(name="Bad", call_moneyness=bad)


def test_prem_diff_scan_window_is_honored_before_entry_time():
    from datetime import UTC, datetime
    from types import SimpleNamespace

    from app.services.algo_engine import _is_entry_moment_valid, _prem_scan_state

    # 16:09 IST (10:39 UTC) is 21 minutes before 16:30 IST with a 30m scan window
    now_ist = datetime(2026, 12, 24, 16, 9, 0, tzinfo=UTC)
    algo = SimpleNamespace(
        entry_time_ist="16:30",
        prem_diff_filter_enabled=True,
        prem_diff_scan_before_minutes=30,
    )
    assert _is_entry_moment_valid(algo, now_ist, "2026-12-24") is True
    in_scan, at_deadline = _prem_scan_state(16 * 60 + 9, 16 * 60 + 30, 30)
    assert in_scan is True and at_deadline is False

    # Outside scan window (15:59 IST) -> False
    assert _is_entry_moment_valid(algo, datetime(2026, 12, 24, 15, 59, 0, tzinfo=UTC), "2026-12-24") is False

    # Filter disabled -> only exact entry minute (16:30)
    algo_off = SimpleNamespace(entry_time_ist="16:30", prem_diff_filter_enabled=False, prem_diff_scan_before_minutes=30)
    assert _is_entry_moment_valid(algo_off, now_ist, "2026-12-24") is False
    assert _is_entry_moment_valid(algo_off, datetime(2026, 12, 24, 16, 30, 0, tzinfo=UTC), "2026-12-24") is True


@pytest.mark.asyncio
async def test_evaluate_algo_cycle_runs_prem_scan_before_entry_minute(monkeypatch):
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services import algo_engine

    # 16:09 IST = 10:39 UTC (21 min before 16:30 IST entry)
    fake_now_utc = datetime(2026, 12, 24, 10, 39, 0, tzinfo=UTC)

    class FakeDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fake_now_utc.astimezone(tz) if tz else fake_now_utc.replace(tzinfo=None)

    monkeypatch.setattr(algo_engine, "datetime", FakeDatetime)
    monkeypatch.setattr(
        algo_engine,
        "public_btc_option_tickers",
        AsyncMock(return_value=[
            {"symbol": "C-BTC-48400-241226", "strike_price": 48400, "product_id": 1, "mark_price": 94.34, "spot_price": 48390.8},
            {"symbol": "P-BTC-48400-241226", "strike_price": 48400, "product_id": 2, "mark_price": 103.11, "spot_price": 48390.8},
        ]),
    )
    monkeypatch.setattr(algo_engine, "_recent_spot_move_pct", AsyncMock(return_value=0.0))
    monkeypatch.setattr(algo_engine, "_add_log", AsyncMock())
    monkeypatch.setattr(algo_engine, "fire_action_email", lambda *a, **k: None)

    algo = SimpleNamespace(
        id=41,
        owner_key="test",
        user_id=1,
        name="4:30 PM BTC Lot Balanced",
        strategy_type="btc_atm_straddle",
        is_active=True,
        execution_mode="paper",
        symbol="BTC",
        expiry_mode="daily",
        call_moneyness="atm",
        put_moneyness="atm",
        entry_time_ist="16:30",
        exit_time_ist="17:30",
        exit_next_day=False,
        active_days_json="[0,1,2,3,4,5,6]",
        lots_per_leg=400,
        normalize_lots_enabled=True,
        total_lots=800,
        normalize_price_source="mark",
        leverage=100,
        sideways_filter_enabled=False,
        max_spot_move_pct=1.2,
        prem_diff_filter_enabled=True,
        max_prem_diff_pct=20.0,
        prem_diff_scan_before_minutes=30,
        prem_diff_enter_on_timeout=True,
        prem_diff_price_source="mark",
        min_combined_premium_usd=0.0,
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        trailing_sl_enabled=False,
        trailing_sl_activate_usd=0.0,
        trailing_activate_unit="usd",
        trailing_sl_offset_usd=0.0,
        trailing_offset_unit="usd",
        disable_tp_on_trailing=False,
        breakeven_enabled=False,
        move_sl_to_breakeven_usd=0.0,
        breakeven_unit="usd",
        breakeven_buffer_usd=0.0,
        last_status="waiting_window",
        last_message="Waiting for 16:30 IST entry window.",
        last_entered_date_ist=None,
        last_run_at=fake_now_utc - timedelta(seconds=10),
        total_pnl_usd=0.0,
        total_runs=0,
    )

    db = SimpleNamespace(
        scalar=AsyncMock(return_value=None),
        add=lambda obj: setattr(obj, "id", 999),
        flush=AsyncMock(),
    )

    res = await algo_engine.evaluate_algo_cycle(db, algo, None)
    assert res["status"] == "entered", f"Expected entry inside scan window, got {res}"
    assert algo.last_entered_date_ist == "2026-12-24"


def test_exit_day_is_derived_for_new_strategies():
    from app.schemas.algo_schemas import AlgoStrategyPayload

    same_day = AlgoStrategyPayload(name="Same day", entry_time_ist="16:30", exit_time_ist="17:30")
    overnight = AlgoStrategyPayload(name="Overnight", entry_time_ist="22:00", exit_time_ist="09:00", exit_next_day=False)
    assert same_day.exit_next_day is False and same_day.sideways_filter_enabled is False
    assert overnight.exit_next_day is True


def test_combined_premium_filter_schema_validation():
    import pytest

    from app.schemas.algo_schemas import AlgoStrategyPayload

    valid = AlgoStrategyPayload(
        name="Max 200",
        combined_prem_filter_enabled=True,
        max_combined_premium_usd=200.0,
    )
    assert valid.combined_prem_filter_enabled is True
    assert valid.max_combined_premium_usd == 200.0

    with pytest.raises(ValueError, match="greater than min"):
        AlgoStrategyPayload(
            name="Bad bounds",
            combined_prem_filter_enabled=True,
            min_combined_premium_usd=250.0,
            max_combined_premium_usd=200.0,
        )


@pytest.mark.asyncio
async def test_combined_premium_max_filter_skips_when_at_or_above_limit(monkeypatch):
    from datetime import UTC, datetime
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services import algo_engine

    fake_now_utc = datetime(2026, 12, 24, 11, 0, 0, tzinfo=UTC)  # 16:30 IST

    class _FakeDT(datetime):
        @classmethod
        def now(cls, tz=None):
            return fake_now_utc if tz is None else fake_now_utc.astimezone(tz)

    monkeypatch.setattr(algo_engine, "datetime", _FakeDT)
    monkeypatch.setattr(algo_engine, "public_btc_option_tickers", AsyncMock(return_value=[{"symbol": "C-BTC-96000-241226"}]))
    monkeypatch.setattr(algo_engine, "public_btc_spot", AsyncMock(return_value=96000.0))
    monkeypatch.setattr(algo_engine, "_recent_spot_move_pct", AsyncMock(return_value=0.1))

    call_t = {"symbol": "C-BTC-96000-241226", "product_id": 101, "strike_price": 96000.0, "mark_price": 100.0}
    put_t = {"symbol": "P-BTC-96000-241226", "product_id": 102, "strike_price": 96000.0, "mark_price": 100.0}
    monkeypatch.setattr(algo_engine, "_pick_atm_straddle", lambda *a, **kw: (call_t, put_t, 200.0))

    algo = SimpleNamespace(
        id=901,
        owner_key="user:1",
        name="Max 200 Test",
        strategy_type="btc_atm_straddle",
        is_active=True,
        execution_mode="paper",
        symbol="BTC",
        expiry_mode="daily",
        call_moneyness="atm",
        put_moneyness="atm",
        entry_time_ist="16:30",
        exit_time_ist="17:30",
        exit_next_day=False,
        active_days_json="[0,1,2,3,4,5,6]",
        lots_per_leg=100,
        normalize_lots_enabled=False,
        total_lots=None,
        normalize_price_source="mark",
        leverage=100,
        sideways_filter_enabled=False,
        max_spot_move_pct=1.2,
        prem_diff_filter_enabled=False,
        combined_prem_filter_enabled=True,
        min_combined_premium_usd=0.0,
        max_combined_premium_usd=200.0,
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        trailing_sl_enabled=False,
        trailing_sl_activate_usd=0.0,
        trailing_activate_unit="usd",
        trailing_sl_offset_usd=0.0,
        trailing_offset_unit="usd",
        disable_tp_on_trailing=False,
        breakeven_enabled=False,
        move_sl_to_breakeven_usd=0.0,
        breakeven_unit="usd",
        breakeven_buffer_usd=0.0,
        last_status="waiting_window",
        last_message="",
        last_entered_date_ist=None,
        last_run_at=None,
        total_pnl_usd=0.0,
        total_runs=0,
    )
    logs = []
    db = SimpleNamespace(scalar=AsyncMock(return_value=None), add=lambda obj: logs.append(obj), flush=AsyncMock())

    # Exact boundary (200.0) must skip because user requested strictly less than 200.
    res = await algo_engine.evaluate_algo_cycle(db, algo, None)
    assert res["status"] == "skipped_high_premium"
    assert algo.last_entered_date_ist is None
    assert len(logs) == 1

    # Repeated tick with same skip status must not spam logs.
    res2 = await algo_engine.evaluate_algo_cycle(db, algo, None)
    assert res2["status"] == "skipped_high_premium"
    assert len(logs) == 1

    # Below 200 (199.5) proceeds to entry.
    monkeypatch.setattr(algo_engine, "_pick_atm_straddle", lambda *a, **kw: (call_t, put_t, 199.5))
    res3 = await algo_engine.evaluate_algo_cycle(db, algo, None)
    assert res3["status"] == "entered"
    assert algo.last_entered_date_ist == "2026-12-24"


@pytest.mark.asyncio
async def test_combined_premium_filter_disabled_ignores_bounds(monkeypatch):
    from datetime import UTC, datetime
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services import algo_engine

    fake_now_utc = datetime(2026, 12, 24, 11, 0, 0, tzinfo=UTC)

    class _FakeDT(datetime):
        @classmethod
        def now(cls, tz=None):
            return fake_now_utc if tz is None else fake_now_utc.astimezone(tz)

    monkeypatch.setattr(algo_engine, "datetime", _FakeDT)
    monkeypatch.setattr(algo_engine, "public_btc_option_tickers", AsyncMock(return_value=[{"symbol": "C-BTC-96000-241226"}]))
    monkeypatch.setattr(algo_engine, "public_btc_spot", AsyncMock(return_value=96000.0))
    monkeypatch.setattr(algo_engine, "_recent_spot_move_pct", AsyncMock(return_value=0.1))

    call_t = {"symbol": "C-BTC-96000-241226", "product_id": 101, "strike_price": 96000.0, "mark_price": 250.0}
    put_t = {"symbol": "P-BTC-96000-241226", "product_id": 102, "strike_price": 96000.0, "mark_price": 250.0}
    monkeypatch.setattr(algo_engine, "_pick_atm_straddle", lambda *a, **kw: (call_t, put_t, 500.0))

    algo = SimpleNamespace(
        id=902,
        owner_key="user:1",
        name="Disabled Filter Test",
        strategy_type="btc_atm_straddle",
        is_active=True,
        execution_mode="paper",
        symbol="BTC",
        expiry_mode="daily",
        call_moneyness="atm",
        put_moneyness="atm",
        entry_time_ist="16:30",
        exit_time_ist="17:30",
        exit_next_day=False,
        active_days_json="[0,1,2,3,4,5,6]",
        lots_per_leg=100,
        normalize_lots_enabled=False,
        total_lots=None,
        normalize_price_source="mark",
        leverage=100,
        sideways_filter_enabled=False,
        max_spot_move_pct=1.2,
        prem_diff_filter_enabled=False,
        combined_prem_filter_enabled=False,
        min_combined_premium_usd=600.0,
        max_combined_premium_usd=200.0,
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        trailing_sl_enabled=False,
        trailing_sl_activate_usd=0.0,
        trailing_activate_unit="usd",
        trailing_sl_offset_usd=0.0,
        trailing_offset_unit="usd",
        disable_tp_on_trailing=False,
        breakeven_enabled=False,
        move_sl_to_breakeven_usd=0.0,
        breakeven_unit="usd",
        breakeven_buffer_usd=0.0,
        last_status="waiting_window",
        last_message="",
        last_entered_date_ist=None,
        last_run_at=None,
        total_pnl_usd=0.0,
        total_runs=0,
    )
    db = SimpleNamespace(scalar=AsyncMock(return_value=None), add=lambda obj: None, flush=AsyncMock())

    res = await algo_engine.evaluate_algo_cycle(db, algo, None)
    assert res["status"] == "entered"
