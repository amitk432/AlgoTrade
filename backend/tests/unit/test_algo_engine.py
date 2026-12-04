from json import dumps
from types import SimpleNamespace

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
        call_symbol="C-BTC-60000-041226",
        put_symbol="P-BTC-60000-041226",
        lots_per_leg=100,
        entry_combined_premium_usd=1000.0,
        orders_json=dumps([
            {"action": "ENTRY", "leg": "CALL", "symbol": "C-BTC-60000-041226", "size": 100, "price": 520.0},
            {"action": "ENTRY", "leg": "PUT", "symbol": "P-BTC-60000-041226", "size": 100, "price": 480.0},
        ]),
    )
    tickers = {
        "C-BTC-60000-041226": {"symbol": "C-BTC-60000-041226", "product_id": 1, "mark_price": 400.0, "contract_value": "0.001", "contract_type": "call_options"},
        "P-BTC-60000-041226": {"symbol": "P-BTC-60000-041226", "product_id": 2, "mark_price": 450.0, "contract_value": "0.001", "contract_type": "put_options"},
    }
    positions, expired = _build_paper_positions(cycle, tickers)
    assert len(positions) == 2
    assert expired is False
    total_pnl = round(sum(p["unrealized_pnl_usd"] for p in positions), 2)
    # Short 100 lots * 0.001 = 0.1 BTC per leg: CE +$12.00 + PE +$3.00 = +$15.00
    assert total_pnl == 15.0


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
    legs = _legs_to_unwind([(call, {"id": 9}), (put, rejected)], 100, [])
    assert [(leg["symbol"], leg["size"]) for leg in legs] == [("C-BTC-60000-041226", -100)]

    # Put "failed" (timeout) but exchange shows it filled; manual extra lots on it are left alone
    live = [{"symbol": "P-BTC-60000-041226", "size": -250}]
    legs = _legs_to_unwind([(call, {"id": 9}), (put, TimeoutError())], 100, live)
    assert [(leg["symbol"], leg["abs_size"]) for leg in legs] == [("C-BTC-60000-041226", 100), ("P-BTC-60000-041226", 100)]

    # Both rejected, nothing on exchange -> nothing to close
    assert _legs_to_unwind([(call, rejected), (put, rejected)], 100, []) == []
