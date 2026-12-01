import pytest


@pytest.mark.functional
@pytest.mark.regression
def test_algo_percent_points_crud_and_emergency_stop(operator_client):
    create = operator_client.create_algo({
        "name": "QA Automated Straddle %",
        "execution_mode": "paper",
        "combined_stop_loss_usd": 50,
        "combined_sl_unit": "percent",
        "combined_take_profit_usd": 50,
        "combined_tp_unit": "percent",
        "lots_per_leg": 100,
    })
    assert create.status_code == 201
    algo = create.json()
    assert algo["combined_sl_unit"] == "percent"
    assert algo["combined_tp_unit"] == "percent"
    assert algo["execution_mode"] == "paper"

    # Reject TP > 100%
    bad = operator_client.create_algo({
        "name": "Invalid TP %",
        "combined_take_profit_usd": 120,
        "combined_tp_unit": "percent",
    })
    assert bad.status_code == 422

    # Emergency stop works safely without closing positions
    stop = operator_client.emergency_stop_algos()
    assert stop.status_code == 200
    assert "paused_count" in stop.json()

    # Cleanup
    assert operator_client.delete_algo(algo["id"]).status_code == 200


@pytest.mark.functional
@pytest.mark.regression
def test_trading_journal_crud_lifecycle(operator_client):
    created = operator_client.create_journal({
        "trade_date": "2026-12-01",
        "symbol": "BTC-STRADDLE",
        "direction": "short",
        "strategy_tag": "atm_straddle",
        "mistake_tag": "none",
        "pnl_usd": 24.5,
        "entry_rationale": "Low IV sideways session",
        "exit_rationale": "50% TP hit",
        "lessons_learned": "Stick to 14:30 IST filter",
    })
    assert created.status_code == 201
    entry_id = created.json()["id"]

    listed = operator_client.list_journal()
    assert listed.status_code == 200
    assert any(e["id"] == entry_id for e in listed.json()["entries"])

    deleted = operator_client.delete_journal(entry_id)
    assert deleted.status_code == 200
