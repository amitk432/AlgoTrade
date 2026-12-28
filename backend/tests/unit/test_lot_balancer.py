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


def test_only_the_algo_option_controls_lot_balancing():
    from app.services.algo_engine import _resolve_algo_leg_lots

    algo = SimpleNamespace(
        lots_per_leg=300,
        total_lots=600,
        normalize_lots_enabled=True,
        normalize_price_source="mark",
    )
    call_t = {"mark_price": 100.0, "contract_value": 0.001}
    put_t = {"mark_price": 20.0, "contract_value": 0.001}

    assert _resolve_algo_leg_lots(algo, call_t, put_t) == (100, 500)
    algo.normalize_lots_enabled = False
    assert _resolve_algo_leg_lots(algo, call_t, put_t) == (300, 300)


def test_auto_straddle_lots_100pct_keeps_5pct_buffer_and_roundtrip_fees():
    from app.services.lot_balancer import calculate_auto_straddle_lots

    # Mirrors user's Delta screenshot: $272.45 balance, BTC $47,841.4, mark $133.9, 200x leverage.
    res = calculate_auto_straddle_lots(
        capital_usd=272.45,
        capital_pct=100.0,
        buffer_pct=5.0,
        spot=47841.4,
        ce_mark=133.9,
        pe_mark=133.9,
        ce_lev=200,
        pe_lev=200,
    )
    # 5% buffer stays reserved even at 100% allocation.
    assert res.buffer_reserved_usd == pytest.approx(13.62, abs=0.01)
    assert res.usable_budget_usd == pytest.approx(258.83, abs=0.01)
    assert res.est_total_req_usd <= res.usable_budget_usd + 0.01
    assert res.ce_lots == res.pe_lots
    # Safely below Delta's 0%-extra-buffer 1062 total lots.
    assert 1000 <= res.total_lots < 1062
    assert res.est_roundtrip_fees_usd > 10.0


def test_auto_straddle_lots_respects_equal_premium_normalization():
    from app.services.lot_balancer import calculate_auto_straddle_lots

    res = calculate_auto_straddle_lots(
        capital_usd=270.0,
        capital_pct=75.0,
        buffer_pct=5.0,
        spot=48000.0,
        ce_mark=180.0,
        pe_mark=60.0,
        ce_lev=200,
        pe_lev=200,
        normalize_equal_premium=True,
    )
    assert res.normalize_equal_premium is True
    assert res.est_total_req_usd <= res.usable_budget_usd + 0.01
    # PE is 3x cheaper, so PE should get roughly 3x the lots of CE.
    assert res.pe_lots > res.ce_lots * 2.8
    assert res.ce_lots * 180.0 == pytest.approx(res.pe_lots * 60.0, rel=0.05)


def test_auto_straddle_lots_applies_ceiling_lot_cap_and_sl_risk_cap():
    from app.services.lot_balancer import calculate_auto_straddle_lots

    # Capital ceiling caps effective capital at $500.
    capped = calculate_auto_straddle_lots(
        capital_usd=5000.0,
        capital_pct=100.0,
        buffer_pct=5.0,
        spot=50000.0,
        ce_mark=200.0,
        pe_mark=200.0,
        ce_lev=200,
        pe_lev=200,
        capital_ceiling_usd=500.0,
    )
    assert capped.effective_capital_usd == 500.0
    assert "capital_ceiling" in capped.capped_by

    # Hard total lots cap.
    lot_capped = calculate_auto_straddle_lots(
        capital_usd=2000.0,
        capital_pct=100.0,
        buffer_pct=5.0,
        spot=50000.0,
        ce_mark=200.0,
        pe_mark=200.0,
        ce_lev=200,
        pe_lev=200,
        max_total_lots=200,
    )
    assert lot_capped.total_lots == 200
    assert "max_total_lots" in lot_capped.capped_by

    # Max SL risk % evaluated on combined entry premium scales lots down.
    risk_capped = calculate_auto_straddle_lots(
        capital_usd=270.0,
        capital_pct=100.0,
        buffer_pct=5.0,
        spot=48000.0,
        ce_mark=300.0,
        pe_mark=300.0,
        ce_lev=200,
        pe_lev=200,
        sl_value=50.0,
        sl_unit="percent",
        max_sl_risk_pct=10.0,
    )
    assert "max_sl_risk_pct" in risk_capped.capped_by
    assert risk_capped.est_sl_loss_usd <= 27.0 + 0.01
    assert risk_capped.sl_risk_pct_of_capital <= 10.1


def test_auto_straddle_lots_tiny_balance_returns_zero_with_warning():
    from app.services.lot_balancer import calculate_auto_straddle_lots

    res = calculate_auto_straddle_lots(
        capital_usd=0.20,
        capital_pct=100.0,
        buffer_pct=5.0,
        spot=50000.0,
        ce_mark=200.0,
        pe_mark=200.0,
        ce_lev=200,
        pe_lev=200,
    )
    assert res.ce_lots == 0
    assert res.pe_lots == 0
    assert any("Insufficient usable budget" in w for w in res.warnings)


def test_clamp_lots_to_depth_scales_proportionally():
    from app.services.lot_balancer import clamp_lots_to_depth

    assert clamp_lots_to_depth(300, 100, 150, 100) == (150, 50)
    assert clamp_lots_to_depth(100, 100, 120, 120) == (100, 100)
    assert clamp_lots_to_depth(100, 100, 0, 50) == (0, 0)


def test_entry_leverage_applies_optional_cap_and_preserves_auto_max(monkeypatch):
    import asyncio

    from app.services import algo_engine

    async def _fake_max(sym: str):
        return 200 if sym.startswith("C-") else 100

    monkeypatch.setattr(algo_engine, "public_max_leverage", _fake_max)
    call_t = {"symbol": "C-BTC-48000-281226"}
    put_t = {"symbol": "P-BTC-48000-281226"}

    uncapped = SimpleNamespace(leverage=100, max_leverage_cap=None)
    assert asyncio.run(algo_engine._entry_leverage(uncapped, call_t, put_t)) == (200, 100)

    capped = SimpleNamespace(leverage=100, max_leverage_cap=50)
    assert asyncio.run(algo_engine._entry_leverage(capped, call_t, put_t)) == (50, 50)

    partial = SimpleNamespace(leverage=100, max_leverage_cap=150)
    assert asyncio.run(algo_engine._entry_leverage(partial, call_t, put_t)) == (150, 100)


def test_algo_schema_sizing_modes_backwards_compatible():
    from app.schemas.algo_schemas import AlgoStrategyPayload

    legacy_bal = AlgoStrategyPayload(name="Legacy Balanced", normalize_lots_enabled=True)
    assert legacy_bal.sizing_mode == "balanced"

    auto = AlgoStrategyPayload(
        name="Auto BTC",
        sizing_mode="auto_pct",
        capital_allocation_pct=100,
        margin_buffer_pct=5,
        virtual_capital_usd=270,
        normalize_lots_enabled=True,
    )
    assert auto.sizing_mode == "auto_pct"
    assert auto.normalize_lots_enabled is True
    assert auto.margin_buffer_pct == 5.0


