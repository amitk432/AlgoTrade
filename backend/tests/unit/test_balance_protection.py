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
