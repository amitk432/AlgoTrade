"""Unit tests for the equal-premium CE/PE lot balancing calculator."""

from types import SimpleNamespace

import pytest

from app.services.lot_balancer import (
    balance_ce_to_pe,
    balance_pe_to_ce,
    calculate_balanced_lots,
    expected_leg_lots,
    split_total_lots,
)


def test_total_split_example_700_300():
    res = split_total_lots(1000, ce_premium=30.0, pe_premium=70.0)
    assert res.ce_lots == 700
    assert res.pe_lots == 300
    assert res.total_lots == 1000
    assert res.ce_btc_qty == pytest.approx(0.7)
    assert res.pe_btc_qty == pytest.approx(0.3)
    assert res.ce_premium_value_usd == pytest.approx(21.0)
    assert res.pe_premium_value_usd == pytest.approx(21.0)
    assert res.premium_imbalance_usd == pytest.approx(0.0)


def test_total_split_example_100_500():
    res = split_total_lots(600, ce_premium=100.0, pe_premium=20.0)
    assert res.ce_lots == 100
    assert res.pe_lots == 500
    assert res.total_lots == 600
    assert res.ce_btc_qty == pytest.approx(0.1)
    assert res.pe_btc_qty == pytest.approx(0.5)
    assert res.ce_premium_value_usd == pytest.approx(10.0)
    assert res.pe_premium_value_usd == pytest.approx(10.0)
    assert res.premium_imbalance_usd == pytest.approx(0.0)


def test_total_split_rounding_preserves_exact_sum_and_min_one():
    res = split_total_lots(1000, ce_premium=123.45, pe_premium=67.89)
    assert res.ce_lots + res.pe_lots == 1000
    assert res.ce_lots >= 1
    assert res.pe_lots >= 1
    # Skewed premium: cheap leg still gets total - 1, expensive leg clamped to 1
    skewed = split_total_lots(10, ce_premium=1000.0, pe_premium=1.0)
    assert skewed.ce_lots == 1
    assert skewed.pe_lots == 9
    assert skewed.total_lots == 10


def test_bidirectional_ce_to_pe_example_1():
    res = balance_ce_to_pe(ce_lots=100, ce_premium=100.0, pe_premium=20.0)
    assert res.base_side == "CE"
    assert res.ce_lots == 100
    assert res.pe_lots == 500
    assert res.ce_btc_qty == pytest.approx(0.1)
    assert res.pe_btc_qty == pytest.approx(0.5)
    assert res.ce_premium_value_usd == pytest.approx(10.0)
    assert res.pe_premium_value_usd == pytest.approx(10.0)


def test_bidirectional_pe_to_ce_example_2():
    res = balance_pe_to_ce(pe_lots=500, ce_premium=100.0, pe_premium=20.0)
    assert res.base_side == "PE"
    assert res.ce_lots == 100
    assert res.pe_lots == 500
    assert res.ce_btc_qty == pytest.approx(0.1)
    assert res.pe_btc_qty == pytest.approx(0.5)
    assert res.ce_premium_value_usd == pytest.approx(10.0)
    assert res.pe_premium_value_usd == pytest.approx(10.0)


def test_bidirectional_dispatcher_symmetry():
    from_ce = calculate_balanced_lots("ce", 100, 100.0, 20.0)
    from_pe = calculate_balanced_lots("PE", from_ce.pe_lots, 100.0, 20.0)
    assert from_pe.ce_lots == 100
    assert from_pe.pe_lots == 500


@pytest.mark.parametrize(
    ("kwargs"),
    [
        {"total_lots": 1, "ce_premium": 50.0, "pe_premium": 50.0},
        {"total_lots": 0, "ce_premium": 50.0, "pe_premium": 50.0},
        {"total_lots": 100, "ce_premium": 0.0, "pe_premium": 50.0},
        {"total_lots": 100, "ce_premium": -10.0, "pe_premium": 50.0},
        {"total_lots": 100, "ce_premium": 50.0, "pe_premium": -5.0},
        {"total_lots": 100, "ce_premium": float("nan"), "pe_premium": 50.0},
        {"total_lots": 100, "ce_premium": 50.0, "pe_premium": float("inf")},
    ],
)
def test_split_total_lots_validation_errors(kwargs):
    with pytest.raises(ValueError):
        split_total_lots(**kwargs)


def test_expected_leg_lots_per_leg_and_fallback():
    cycle = SimpleNamespace(
        call_symbol="C-BTC-90000-231226",
        put_symbol="P-BTC-90000-231226",
        lots_per_leg=100,
        call_lots=700,
        put_lots=300,
    )
    assert expected_leg_lots(cycle, "C-BTC-90000-231226") == 700
    assert expected_leg_lots(cycle, "P-BTC-90000-231226") == 300
    legacy = SimpleNamespace(
        call_symbol="C-BTC-90000-231226",
        put_symbol="P-BTC-90000-231226",
        lots_per_leg=100,
        call_lots=None,
        put_lots=None,
    )
    assert expected_leg_lots(legacy, "C-BTC-90000-231226") == 100
    assert expected_leg_lots(legacy, "P-BTC-90000-231226") == 100


def test_profile_master_switch_controls_algo_lot_resolution():
    from app.services.algo_engine import _resolve_algo_leg_lots

    algo = SimpleNamespace(
        lots_per_leg=300,
        total_lots=600,
        normalize_lots_enabled=True,
        normalize_price_source="mark",
    )
    call_t = {"mark_price": 100.0, "contract_value": 0.001}
    put_t = {"mark_price": 20.0, "contract_value": 0.001}

    acct_on = SimpleNamespace(lot_balancing_enabled=True)
    acct_off = SimpleNamespace(lot_balancing_enabled=False)

    assert _resolve_algo_leg_lots(algo, call_t, put_t, account=acct_on) == (100, 500)
    assert _resolve_algo_leg_lots(algo, call_t, put_t, account=acct_off) == (300, 300)

