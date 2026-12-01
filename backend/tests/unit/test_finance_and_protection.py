import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.services.finance_math import (
    aggregate_greeks,
    is_option,
    mark_pnl,
    option_exit_price,
    to_usd,
)
from app.services.portfolio_services import evaluate_balance_protection


def test_option_exit_price_and_pnl():
    # Long option uses best_bid; short option uses best_ask; missing quotes fall back to mark_price
    assert option_exit_price(5000, 0.55, {"best_bid": "0.1", "best_ask": "0.3"}) == 0.1
    assert option_exit_price(-100, 534.2, {"best_bid": "530", "best_ask": "538"}) == 538.0
    assert option_exit_price(100, 12.5, {}) == 12.5
    assert mark_pnl(2.0196, 0.1, 5000, 0.001) == -9.598
    assert mark_pnl(250.0, 192.0, -100, 0.001) == 5.8
    assert to_usd(850.0, "INR") == 10.0
    assert is_option("call_options", "C-BTC-60000-301126") is True
    assert aggregate_greeks([{"greeks": {"delta": "0.5", "theta": "-10", "vega": "2.5", "gamma": "0.01"}}]) == {
        "delta": 0.5,
        "gamma": 0.01,
        "theta": -10.0,
        "vega": 2.5,
    }


def test_balance_protection_hard_loss_and_trailing_sl():
    async def _run():
        acct = SimpleNamespace(
            id=42,
            delta_key_encrypted="enc",
            balance_protection_enabled=True,
            balance_protection_max_loss_usd="50",
            balance_protection_trailing_enabled=True,
            balance_protection_trail_activation_usd="15",
            balance_protection_breakeven_profit_usd="2",
            balance_protection_trail_offset_usd="10",
            balance_protection_peak_pnl_usd=None,
            balance_protection_locked_floor_usd=None,
            balance_protection_last_triggered_at=None,
            balance_protection_last_reason=None,
        )
        # 1) Below activation (+10 < +15) -> no trigger, no peak set
        with patch(
            "app.services.portfolio_services.close_all_active_positions",
            new=AsyncMock(return_value=[{"symbol": "A"}]),
        ) as mock_close:
            assert await evaluate_balance_protection(None, acct, [{"unrealized_pnl_usd": 10.0}], client=object()) is None
            assert acct.balance_protection_peak_pnl_usd is None

            # 2) Hits activation (+15) -> locks floor = max(2, 15-10) = 5.0
            assert await evaluate_balance_protection(None, acct, [{"unrealized_pnl_usd": 15.0}], client=object()) is None
            assert acct.balance_protection_peak_pnl_usd == 15.0
            assert acct.balance_protection_locked_floor_usd == 5.0

            # 3) Rises to +22 -> floor = 12.0
            assert await evaluate_balance_protection(None, acct, [{"unrealized_pnl_usd": 22.0}], client=object()) is None
            assert acct.balance_protection_locked_floor_usd == 12.0

            # 4) Drops to +11.5 -> triggers close and resets state on full closure
            res = await evaluate_balance_protection(None, acct, [{"unrealized_pnl_usd": 11.5}], client=object())
            assert res is not None and res["trigger_kind"] == "trailing_sl"
            assert mock_close.await_count == 1
            assert acct.balance_protection_peak_pnl_usd is None
            assert acct.balance_protection_locked_floor_usd is None

        # 5) Partial closure failure preserves locked floor & peak for retry
        acct.balance_protection_last_triggered_at = None
        acct.balance_protection_peak_pnl_usd = 20.0
        acct.balance_protection_locked_floor_usd = 10.0
        with patch(
            "app.services.portfolio_services.close_all_active_positions",
            new=AsyncMock(return_value=[{"symbol": "A"}]),
        ):
            res_partial = await evaluate_balance_protection(
                None,
                acct,
                [{"unrealized_pnl_usd": 5.0}, {"unrealized_pnl_usd": 4.0}],
                client=object(),
            )
            assert res_partial is not None and res_partial["closed_count"] == 1
            assert acct.balance_protection_peak_pnl_usd == 20.0
            assert acct.balance_protection_locked_floor_usd == 10.0

        # 6) Hard loss limit triggers even before trailing activation
        acct.balance_protection_last_triggered_at = None
        with patch(
            "app.services.portfolio_services.close_all_active_positions",
            new=AsyncMock(return_value=[{"symbol": "A"}]),
        ):
            res_loss = await evaluate_balance_protection(
                None, acct, [{"unrealized_pnl_usd": -50.0}], client=object()
            )
            assert res_loss is not None and res_loss["trigger_kind"] == "max_loss"

    asyncio.run(_run())


def test_breakeven_to_trailing_sl_email_transitions():
    async def _run():
        acct = SimpleNamespace(
            id=2,
            name="Trader",
            email="t@example.com",
            delta_key_encrypted="enc",
            balance_protection_enabled=True,
            balance_protection_max_loss_usd="50",
            balance_protection_breakeven_enabled=True,
            balance_protection_breakeven_activation_usd="12",
            balance_protection_breakeven_profit_usd="1",
            balance_protection_trailing_enabled=True,
            balance_protection_trail_activation_usd="15",
            balance_protection_trail_offset_usd="4",
            balance_protection_peak_pnl_usd=None,
            balance_protection_locked_floor_usd=None,
            balance_protection_last_triggered_at=None,
            balance_protection_last_reason=None,
        )
        events: list[tuple[str, float]] = []

        def _capture(account, **kwargs):
            events.append((kwargs["event_type"], float(kwargs["floor_pnl_usd"])))

        with patch("app.services.portfolio_services.fire_action_email", side_effect=_capture):
            # Step 1: Breakeven activates at $12 -> locks floor at +$1.00 and fires BREAKEVEN LOCKED
            await evaluate_balance_protection(None, acct, [{"unrealized_pnl_usd": 12.0}], client=object())
            assert acct.balance_protection_locked_floor_usd == 1.0
            assert events[-1] == ("BREAKEVEN LOCKED", 1.0)

            # Step 2: Trailing SL activates at $15.04 -> floor jumps to +$11.04 and fires TRAILING SL ACTIVE
            await evaluate_balance_protection(None, acct, [{"unrealized_pnl_usd": 15.04}], client=object())
            assert acct.balance_protection_locked_floor_usd == 11.04
            assert events[-1] == ("TRAILING SL ACTIVE", 11.04)

    asyncio.run(_run())
