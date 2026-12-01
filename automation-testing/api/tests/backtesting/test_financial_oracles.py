from types import SimpleNamespace

import pytest
from app.services.algo_engine import evaluate_trailing_stop_loss, resolve_algo_sl_tp_usd
from app.services.finance_math import mark_pnl, option_exit_price
from app.services.quant_research import run_monte_carlo
from hypothesis import given
from hypothesis import strategies as st
from oracle import (
    oracle_algo_sl_tp_usd,
    oracle_option_exit_price,
    oracle_option_upnl_usd,
    oracle_portfolio_metrics,
    oracle_trailing_floor_usd,
)


@pytest.mark.financial_accuracy
def test_oracle_parity_option_upnl_and_algo_sl_tp():
    assert option_exit_price(-100, 200.0, {"best_bid": 180.0, "best_ask": 192.0}) == oracle_option_exit_price(
        "short", 200.0, 180.0, 192.0
    )
    assert mark_pnl(198.0, 192.0, -100) == oracle_option_upnl_usd("short", 100, 198.0, 192.0)

    algo = SimpleNamespace(
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        lots_per_leg=100,
    )
    positions = [
        {"entry_price": 600.0, "abs_size": 100, "contract_value": 0.001},
        {"entry_price": 400.0, "abs_size": 100, "contract_value": 0.001},
    ]
    sl_prod, tp_prod = resolve_algo_sl_tp_usd(algo, positions)
    assert sl_prod == oracle_algo_sl_tp_usd("percent", 50.0, [(600.0, 100), (400.0, 100)])
    assert tp_prod == 50.0


@pytest.mark.financial_accuracy
def test_oracle_parity_trailing_protection_sequence():
    # PRD deterministic scenario: Act $15, BE $2, Offset $10
    floor = None
    peak = None
    for pnl, expected_floor in [(14.0, None), (15.0, 5.0), (20.0, 10.0), (30.0, 20.0), (25.0, 20.0)]:
        res = evaluate_trailing_stop_loss(
            trailing_enabled=True,
            activate_usd=15.0,
            offset_usd=10.0,
            hard_sl_usd=50.0,
            hard_tp_usd=200.0,
            peak_pnl_usd=peak,
            current_pnl_usd=pnl,
            breakeven_activate_usd=0.0,
        )
        peak = res["peak_pnl_usd"]
        floor = res["floor_pnl_usd"]
        o_floor = oracle_trailing_floor_usd(
            trailing_enabled=True,
            activate_usd=15.0,
            breakeven_profit_usd=0.0,
            trail_offset_usd=10.0,
            peak_pnl_usd=peak,
            prev_floor_usd=None if pnl <= 15.0 else floor,
        )
        assert floor == expected_floor
        if o_floor is not None:
            assert floor == o_floor


@pytest.mark.financial_accuracy
@given(
    pnls=st.lists(st.floats(min_value=-50.0, max_value=50.0, allow_nan=False, allow_infinity=False), min_size=5, max_size=30)
)
def test_monte_carlo_percentile_monotonic_invariant(pnls):
    mc = run_monte_carlo(pnls, initial_capital=100.0, simulations=100, seed=7)
    p = mc["return_pct_percentiles"]
    assert p["p5"] <= p["p25"] <= p["p50"] <= p["p75"] <= p["p95"]
    assert 0.0 <= mc["depletion_probability_pct"] <= 100.0
    m = oracle_portfolio_metrics(pnls, 100.0)
    assert 0.0 <= m["win_rate_pct"] <= 100.0
