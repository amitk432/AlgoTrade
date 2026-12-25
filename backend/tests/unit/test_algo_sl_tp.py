from datetime import date
from decimal import Decimal
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.routes.gold_route import GoldOptionsStraddleRequest
from app.schemas.algo_schemas import AlgoStrategyPayload
from app.schemas.backtest_schemas import StraddleSummaryRequest
from app.schemas.profile_schemas import ProfileUpdateRequest
from app.services.algo_engine import evaluate_trailing_stop_loss, resolve_algo_sl_tp_usd
from app.strategies.btc_atm_straddle import StraddleRules, trades_at_exits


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


def test_evaluate_trailing_sl_gross_be_then_trail_supersedes():
    # Hard SL -$60, Hard TP +$60, Fees $3.50 + Buffer $1.00 = +$4.50 BE floor
    # BE activates at $12 gross; Trailing activates at $15 gross with 50% peak offset.
    be_only = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=6.0,
        hard_sl_usd=60.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=0.0,
        current_pnl_usd=12.0,
        breakeven_enabled=True,
        breakeven_activate_usd=12.0,
        breakeven_buffer_usd=1.0,
        estimated_fees_usd=3.5,
    )
    assert be_only["action"] == "hold"
    assert be_only["floor_pnl_usd"] == 4.5
    assert be_only["active_rule"] == "breakeven"
    assert be_only["breakeven_superseded"] is False

    # Pullback before trailing triggers closes via breakeven
    be_close = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=6.0,
        hard_sl_usd=60.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=12.0,
        current_pnl_usd=4.4,
        breakeven_enabled=True,
        breakeven_activate_usd=12.0,
        breakeven_buffer_usd=1.0,
        estimated_fees_usd=3.5,
    )
    assert be_close["action"] == "close_trailing_sl"
    assert be_close["active_rule"] == "breakeven"
    assert "breakeven SL floor" in be_close["reason"]

    # Peak reaches $20 gross (50% peak offset = $10) -> trail floor $10 >= BE floor $4.5 -> supersedes BE
    trail_hold = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=60.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=12.0,
        current_pnl_usd=20.0,
        breakeven_enabled=True,
        breakeven_activate_usd=12.0,
        breakeven_buffer_usd=1.0,
        estimated_fees_usd=3.5,
    )
    assert trail_hold["action"] == "hold"
    assert trail_hold["floor_pnl_usd"] == 10.0
    assert trail_hold["active_rule"] == "trailing"
    assert trail_hold["breakeven_superseded"] is True

    trail_close = evaluate_trailing_stop_loss(
        trailing_enabled=True,
        activate_usd=15.0,
        offset_usd=10.0,
        hard_sl_usd=60.0,
        hard_tp_usd=60.0,
        peak_pnl_usd=20.0,
        current_pnl_usd=10.0,
        breakeven_enabled=True,
        breakeven_activate_usd=12.0,
        breakeven_buffer_usd=1.0,
        estimated_fees_usd=3.5,
    )
    assert trail_close["action"] == "close_trailing_sl"
    assert trail_close["active_rule"] == "trailing"
    assert "trailing SL floor" in trail_close["reason"]


def test_btc_atm_straddle_breakeven_superseded_by_trailing():
    rules = StraddleRules(
        stop_loss={"unit": "percent", "value": Decimal(50)},
        take_profit={"unit": "percent", "value": Decimal(80)},
        breakeven_enabled=True,
        breakeven_activation_points=Decimal(50),
        breakeven_buffer_points=Decimal(10),
        trailing_sl_enabled=True,
        trailing_activation_points=Decimal(100),
        trailing_offset_pct_of_peak=Decimal(50),
    )
    # Entry credit 600 pts (300 + 300). Quotes drop Prem to 400 (+200 profit -> peak 200, trail floor 100), then bounce to 510 (+90 <= 100)
    quotes = [
        (1000, Decimal(260), Decimal(260)),  # prem 520 (+80 -> BE armed at 10)
        (1060, Decimal(200), Decimal(200)),  # prem 400 (+200 -> Trail armed at 100, disables BE)
        (1120, Decimal(255), Decimal(255)),  # prem 510 (+90 <= 100 -> exits trailing_stop_loss)
    ]
    trades = list(trades_at_exits(Decimal(300), Decimal(300), {2000}, quotes, rules, spot=Decimal(50000)))
    assert len(trades) == 1
    assert trades[0].reason == "trailing_stop_loss"


def test_btc_backtest_breakeven_waits_until_pnl_has_been_above_its_floor():
    rules = StraddleRules(
        stop_loss={"unit": "percent", "value": Decimal(50)}, take_profit={"unit": "percent", "value": Decimal(80)},
        breakeven_enabled=True, breakeven_activation_points=Decimal(20), breakeven_buffer_points=Decimal(40),
    )
    # Entry 600: +30 passes the activation but not the +40 floor, +50 locks it, +35 falls back through it.
    quotes = [(1000, Decimal(285), Decimal(285)), (1060, Decimal(275), Decimal(275)), (1120, Decimal(282), Decimal(283))]
    trades = list(trades_at_exits(Decimal(300), Decimal(300), {2000}, quotes, rules, spot=Decimal(50000)))
    assert [(t.reason, t.exit_at) for t in trades] == [("breakeven_stop", 1120)]


def test_validation_bounds_across_schemas():
    with pytest.raises(ValidationError):
        AlgoStrategyPayload(name="Bad BE", breakeven_unit="percent", move_sl_to_breakeven_usd=105)
    with pytest.raises(ValidationError):
        AlgoStrategyPayload(name="Bad Trail", trailing_offset_unit="percent", trailing_sl_offset_usd=110)
    with pytest.raises(ValidationError):
        GoldOptionsStraddleRequest(start_date=date(2026, 12, 1), end_date=date(2026, 12, 2), tp_unit="percent", tp_value=120)
    with pytest.raises(ValidationError):
        GoldOptionsStraddleRequest(start_date=date(2026, 12, 1), end_date=date(2026, 12, 2), trailing_offset_unit="percent", trailing_offset_usd=101)
    with pytest.raises(ValidationError):
        StraddleSummaryRequest(
            start_date=date(2026, 12, 1),
            end_date=date(2026, 12, 2),
            breakeven_activation_unit="percent",
            breakeven_activation_usd=Decimal(150),
        )
    with pytest.raises(ValidationError):
        ProfileUpdateRequest(balance_protection_max_loss_unit="percent", balance_protection_max_loss_usd=Decimal(105))
