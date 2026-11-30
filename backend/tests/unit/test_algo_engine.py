from app.services.algo_engine import evaluate_trailing_stop_loss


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
