"""Unit tests for automatic default 50% SL / 50% TP grouping."""

import pytest

from app.services.portfolio_services import default_50_sl_tp_groups


def _sample_straddle():
    return [
        {
            "product_id": 101,
            "symbol": "C-BTC-47200-231226",
            "side": "short",
            "size": -400,
            "abs_size": 400,
            "entry_price": 131.0,
            "mark_price": 123.24,
            "contract_value": 0.001,
            "unrealized_pnl_usd": 3.10,
            "realizable_pnl_usd": 2.80,
        },
        {
            "product_id": 102,
            "symbol": "P-BTC-47200-231226",
            "side": "short",
            "size": -400,
            "abs_size": 400,
            "entry_price": 66.0,
            "mark_price": 40.79,
            "contract_value": 0.001,
            "unrealized_pnl_usd": 10.08,
            "realizable_pnl_usd": 9.60,
        },
    ]


def test_default_50_sl_tp_groups_straddle_exact_values():
    groups = default_50_sl_tp_groups(_sample_straddle(), open_orders=[], algo_symbols=set())
    assert len(groups) == 1
    g = groups[0]
    assert g["kind"] == "straddle"
    assert g["label"] == "BTC-47200-231226"
    assert g["entry_notional_usd"] == pytest.approx(78.80)
    assert g["sl_usd"] == pytest.approx(-39.40)
    assert g["tp_usd"] == pytest.approx(39.40)


def test_default_50_sl_tp_skips_positions_with_exchange_stops_or_algo():
    positions = _sample_straddle()
    # Both legs covered by open live algo
    assert default_50_sl_tp_groups(positions, open_orders=[], algo_symbols={"C-BTC-47200-231226", "P-BTC-47200-231226"}) == []
    # One leg has an exchange SL order -> only the unprotected leg gets default 50%
    orders = [{"symbol": "C-BTC-47200-231226", "stop_order_type": "stop_loss_order"}]
    groups = default_50_sl_tp_groups(positions, open_orders=orders, algo_symbols=set())
    assert len(groups) == 1
    assert groups[0]["kind"] == "single"
    assert groups[0]["symbols"] == ["P-BTC-47200-231226"]
    assert groups[0]["sl_usd"] == pytest.approx(-13.20)
    assert groups[0]["tp_usd"] == pytest.approx(13.20)


def test_default_50_sl_tp_never_closes_unless_the_user_turned_it_on():
    import asyncio
    from types import SimpleNamespace

    class NoCalls:
        def __getattr__(self, name):
            raise AssertionError(f"exchange call while the automatic SL/TP is off: {name}")

    from app.models.user_models import User
    from app.services.portfolio_services import check_default_50_sl_tp

    positions = [{"symbol": "C-BTC-50400-261226", "size": -501, "entry_price": 76.0, "contract_value": 0.001, "unrealized_pnl_usd": 38.0}]
    for account in (SimpleNamespace(trading_mode="live"), SimpleNamespace(trading_mode="live", default_sl_tp_enabled=False)):
        assert asyncio.run(check_default_50_sl_tp(None, account, positions, NoCalls())) is None
    assert User.__table__.c.default_sl_tp_enabled.default.arg is False
    assert User.__table__.c.lot_balancing_enabled.default.arg is False
