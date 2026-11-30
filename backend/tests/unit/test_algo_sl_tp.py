from types import SimpleNamespace

from app.services.algo_engine import resolve_algo_sl_tp_usd


def test_resolve_algo_sl_tp_percent_matches_entry_premium_formula():
    # Straddle: Call entry = 600, Put entry = 400 -> 1000 pts total, 100 lots (0.1 BTC)
    # 50% of 1000 pts = 500 pts = $50.00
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
    sl_usd, tp_usd = resolve_algo_sl_tp_usd(algo, positions)
    assert sl_usd == 50.0
    assert tp_usd == 50.0


def test_resolve_algo_sl_tp_points_and_usd():
    algo_pts = SimpleNamespace(
        combined_stop_loss_usd=500.0,
        combined_sl_unit="points",
        combined_take_profit_usd=300.0,
        combined_tp_unit="points",
        lots_per_leg=100,
    )
    positions = [
        {"entry_price": 600.0, "abs_size": 100, "contract_value": 0.001},
        {"entry_price": 400.0, "abs_size": 100, "contract_value": 0.001},
    ]
    sl_usd, tp_usd = resolve_algo_sl_tp_usd(algo_pts, positions)
    assert sl_usd == 50.0
    assert tp_usd == 30.0

    algo_usd = SimpleNamespace(
        combined_stop_loss_usd=75.0,
        combined_sl_unit="usd",
        combined_take_profit_usd=120.0,
        combined_tp_unit="usd",
        lots_per_leg=100,
    )
    assert resolve_algo_sl_tp_usd(algo_usd, positions) == (75.0, 120.0)
