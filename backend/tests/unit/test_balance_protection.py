import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.services.portfolio_services import evaluate_balance_protection


def _make_account(**overrides):
    defaults = {
        "id": 1,
        "balance_protection_enabled": True,
        "balance_protection_max_loss_usd": "50",
        "balance_protection_last_triggered_at": None,
        "balance_protection_last_reason": None,
        "delta_key_encrypted": "encrypted-key",
    }
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def _make_db():
    return SimpleNamespace(flush=AsyncMock())


def test_triggers_at_exact_50_loss_and_closes_all_positions():
    account = _make_account()
    db = _make_db()
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 999}))
    positions = [
        {"product_id": 101, "symbol": "C-BTC-60000", "size": -100, "abs_size": 100, "unrealized_pnl_usd": -30.0},
        {"product_id": 102, "symbol": "P-BTC-60000", "size": 50, "abs_size": 50, "unrealized_pnl_usd": -20.0},
    ]

    result = asyncio.run(evaluate_balance_protection(db, account, positions, client))

    assert result is not None
    assert result["triggered"] is True
    assert result["closed_count"] == 2
    assert result["combined_pnl_usd"] == -50.0
    assert client.place_order.await_count == 2

    calls = [c.args[0] for c in client.place_order.await_args_list]
    assert calls[0] == {
        "product_id": 101,
        "side": "buy",
        "size": 100,
        "order_type": "market_order",
        "reduce_only": True,
    }
    assert calls[1] == {
        "product_id": 102,
        "side": "sell",
        "size": 50,
        "order_type": "market_order",
        "reduce_only": True,
    }
    assert account.balance_protection_last_triggered_at is not None
    assert "Closed 2/2" in account.balance_protection_last_reason
    db.flush.assert_awaited_once()


def test_does_not_trigger_below_threshold():
    account = _make_account()
    db = _make_db()
    client = SimpleNamespace(place_order=AsyncMock())
    positions = [
        {"product_id": 101, "symbol": "C-BTC-60000", "size": -100, "abs_size": 100, "unrealized_pnl_usd": -49.99},
    ]

    result = asyncio.run(evaluate_balance_protection(db, account, positions, client))

    assert result is None
    client.place_order.assert_not_awaited()


def test_does_not_trigger_when_disabled_or_missing_key():
    positions = [
        {"product_id": 101, "symbol": "C-BTC-60000", "size": -100, "abs_size": 100, "unrealized_pnl_usd": -80.0},
    ]
    client = SimpleNamespace(place_order=AsyncMock())

    disabled = _make_account(balance_protection_enabled=False)
    assert asyncio.run(evaluate_balance_protection(_make_db(), disabled, positions, client)) is None

    no_key = _make_account(delta_key_encrypted=None)
    assert asyncio.run(evaluate_balance_protection(_make_db(), no_key, positions, client)) is None

    cooldown = _make_account(balance_protection_last_triggered_at=datetime.now(UTC))
    assert asyncio.run(evaluate_balance_protection(_make_db(), cooldown, positions, client)) is None
    client.place_order.assert_not_awaited()


def test_pct_of_tp_breakeven_and_pct_of_peak_trailing():
    # Max loss = $50 -> 40% of TP ($50) = $20 activation; 30% of Peak ($30) = $9 offset -> floor $21
    account = _make_account(
        balance_protection_max_loss_usd="50",
        balance_protection_breakeven_enabled=True,
        balance_protection_breakeven_activation_usd="40",
        balance_protection_breakeven_unit="percent",
        balance_protection_breakeven_profit_usd="1",
        balance_protection_trailing_enabled=True,
        balance_protection_trail_activation_usd="60",
        balance_protection_trail_activate_unit="percent",
        balance_protection_trail_offset_usd="30",
        balance_protection_trail_offset_unit="percent",
    )
    db = _make_db()
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 1000}))
    pos = [{"product_id": 101, "symbol": "C-BTC-60000", "size": -100, "abs_size": 100, "entry_price": 500, "mark_price": 480, "spot_price": 60000, "unrealized_pnl_usd": 20.0}]
    # Hits 40% of TP ($20) -> activates breakeven lock, not yet trailing ($30)
    assert asyncio.run(evaluate_balance_protection(db, account, pos, client)) is None
    assert account.balance_protection_locked_floor_usd is not None
    # Hits 60% of TP ($30) -> activates trailing with $9 offset (30% of $30 Peak) -> floor = $21
    pos[0]["unrealized_pnl_usd"] = 30.0
    assert asyncio.run(evaluate_balance_protection(db, account, pos, client)) is None
    assert account.balance_protection_locked_floor_usd >= 21.0
    # Pulls back to $20.5 -> triggers trailing SL close
    pos[0]["unrealized_pnl_usd"] = 20.5
    res = asyncio.run(evaluate_balance_protection(db, account, pos, client))
    assert res is not None
    assert res["trigger_kind"] == "trailing_sl"
    client.place_order.assert_awaited_once()


def test_percent_day_capital_includes_today_realized_loss():
    account = _make_account(
        balance_protection_max_loss_usd="10",
        balance_protection_max_loss_unit="percent",
    )
    # Current Day Balance = $500 -> 10% limit = $50; already lost -$30 realized today
    snap = SimpleNamespace(opening_balance_usd=500.0, deposits_usd=0.0, net_realized_pnl_usd=-30.0)
    db = SimpleNamespace(flush=AsyncMock(), scalar=AsyncMock(return_value=snap))
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 2001}))

    # Open net exit P&L -$15 -> day total -$45 > -$50 -> hold
    pos = [{"product_id": 101, "symbol": "C-BTC-60000", "size": -100, "abs_size": 100, "unrealized_pnl_usd": -15.0}]
    assert asyncio.run(evaluate_balance_protection(db, account, pos, client)) is None
    client.place_order.assert_not_awaited()

    # Open net exit P&L drops to -$22 -> day total -$52 <= -$50 -> trigger max_loss
    pos[0]["unrealized_pnl_usd"] = -22.0
    res = asyncio.run(evaluate_balance_protection(db, account, pos, client))
    assert res is not None
    assert res["trigger_kind"] == "max_loss"
    assert "day capital $500.00 (-$50.00)" in account.balance_protection_last_reason
    client.place_order.assert_awaited_once()


def test_breakeven_waits_until_pnl_has_been_above_its_floor():
    client = SimpleNamespace(place_order=AsyncMock(return_value={"id": 1}))
    position = {"product_id": 1, "symbol": "C-BTC-44500", "size": -200, "abs_size": 200, "entry_price": 300.0,
                "mark_price": 285.0, "spot_price": 44800.0, "unrealized_pnl_usd": 3.0, "realizable_pnl_usd": 3.0}
    be = {"balance_protection_enabled": False, "balance_protection_breakeven_enabled": True,
          "balance_protection_breakeven_activation_usd": "2", "balance_protection_breakeven_profit_usd": "1",
          "balance_protection_position_key": "C-BTC-44500:-200"}

    def run(**state):
        account = _make_account(**be, **state)
        return asyncio.run(evaluate_balance_protection(_make_db(), account, [position], client))

    assert run() is None  # activation $2 is passed, but fees + $1 is above the $3 made so far
    client.place_order.assert_not_awaited()
    # Already locked, by an earlier high or by the user's own Breakeven button: still closes.
    assert run(balance_protection_locked_floor_usd=4.0, balance_protection_peak_pnl_usd=3.5)["trigger_kind"] == "breakeven_sl"
