import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.routes import algo_route
from app.services import portfolio_services
from app.workers import algo_loop


def test_algo_loop_interval_and_run_once_handles_email_failure(monkeypatch):
    assert algo_loop.loop_interval_seconds(100) == 0.5
    assert algo_loop.loop_interval_seconds(1000) == 1.0

    monkeypatch.setattr(algo_loop, "run_active_algos_tick", AsyncMock(return_value=2))
    monkeypatch.setattr(algo_loop, "flush_pending_emails", AsyncMock(side_effect=RuntimeError("smtp down")))

    assert asyncio.run(algo_loop.run_once()) == 2


def test_list_algos_sorts_main_chart_by_plotted_time():
    t0 = datetime(2026, 12, 8, 5, 12, tzinfo=UTC)
    algo = SimpleNamespace(
        id=15,
        owner_key="user:2",
        name="Sideways Gold (XAUT) ATM Straddle",
        strategy_type="xaut_atm_straddle",
        is_active=True,
        execution_mode="paper",
        symbol="XAUT",
        expiry_mode="daily",
        entry_time_ist="22:00",
        exit_time_ist="21:15",
        exit_next_day=True,
        active_days_json="[0,1,2,3,4,5,6]",
        lots_per_leg=1000,
        leverage=50,
        sideways_filter_enabled=True,
        max_spot_move_pct=1.2,
        min_combined_premium_usd=0.0,
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        trailing_sl_enabled=True,
        trailing_sl_activate_usd=20.0,
        trailing_activate_unit="percent",
        trailing_sl_offset_usd=50.0,
        trailing_offset_unit="percent",
        disable_tp_on_trailing=False,
        breakeven_enabled=True,
        move_sl_to_breakeven_usd=20.0,
        breakeven_unit="percent",
        breakeven_buffer_usd=1.0,
        trailing_peak_pnl_usd=15.0,
        trailing_floor_pnl_usd=4.5,
        last_entered_date_ist="2026-12-08",
        last_run_at=t0 + timedelta(hours=28),
        last_status="monitoring",
        last_message="monitoring",
        total_runs=2,
        total_pnl_usd=19.92,
        created_at=t0,
        updated_at=t0,
    )
    # Closed cycle exited AFTER the open cycle was entered, so chronological chart order is open -> closed.
    closed_cycle = SimpleNamespace(
        id=38,
        algo_id=15,
        algo_name=algo.name,
        owner_key="user:2",
        mode="paper",
        status="closed",
        leverage=50,
        entry_time_utc=t0,
        exit_time_utc=t0 + timedelta(hours=28),
        entry_spot_usd=3740.0,
        exit_spot_usd=3760.0,
        starting_capital_usd=100.0,
        ending_capital_usd=105.32,
        capital_return_pct=5.32,
        call_symbol="C-XAUT-3740-091226",
        put_symbol="P-XAUT-3740-091226",
        lots_per_leg=1000,
        entry_combined_premium_usd=25.0,
        exit_combined_premium_usd=19.0,
        orders_json="[]",
        gross_pnl_usd=6.0,
        fees_usd=0.68,
        net_pnl_usd=5.32,
        peak_pnl_usd=7.0,
        close_reason="Scheduled exit",
    )
    open_cycle = SimpleNamespace(
        id=39,
        algo_id=15,
        algo_name=algo.name,
        owner_key="user:2",
        mode="paper",
        status="paper",
        leverage=50,
        entry_time_utc=t0 + timedelta(hours=17),
        exit_time_utc=None,
        entry_spot_usd=3750.0,
        exit_spot_usd=None,
        starting_capital_usd=100.0,
        ending_capital_usd=114.60,
        capital_return_pct=14.6,
        call_symbol="C-XAUT-3750-091226",
        put_symbol="P-XAUT-3750-091226",
        lots_per_leg=1000,
        entry_combined_premium_usd=26.0,
        exit_combined_premium_usd=11.0,
        orders_json="[]",
        gross_pnl_usd=15.28,
        fees_usd=0.68,
        net_pnl_usd=14.6,
        peak_pnl_usd=15.28,
        close_reason=None,
    )

    class FakeDb:
        def __init__(self):
            self.calls = 0

        async def scalars(self, _stmt):
            self.calls += 1
            data = [[algo], [], [closed_cycle, open_cycle]][self.calls - 1]
            return SimpleNamespace(all=lambda: data)

        async def execute(self, _stmt):
            return [(38, {"stop_loss_usd": -30, "samples": [1]}), (39, None)]

    account = SimpleNamespace(id=2, email="amit@example.com")
    res = asyncio.run(algo_route.algo_overview(account, FakeDb()))
    times = [pt["time"] for pt in res["main_chart"]]
    assert times == sorted(times)
    assert [pt["cycle_id"] for pt in res["main_chart"]] == [39, 38]
    assert res["main_chart"][-1]["cumulative_pnl_usd"] == 19.92
    assert [c["exit_thresholds"] for c in res["cycles"]] == [{"stop_loss_usd": -30}, None]
    assert [pt["cycle_id"] for pt in res["algos"][0]["stats"]["equity_curve"]] == [39, 38]


def test_capture_active_snapshot_skips_option_tickers_when_flat(monkeypatch):
    ticker_calls = 0

    async def fail_option_tickers(*_args, **_kwargs):
        nonlocal ticker_calls
        ticker_calls += 1
        return []

    monkeypatch.setattr(portfolio_services, "resolve_user_delta_credentials", lambda _acc: ("k", "s"))
    monkeypatch.setattr(
        portfolio_services,
        "DeltaClient",
        lambda *a, **k: SimpleNamespace(
            wallet_balances=AsyncMock(return_value=[{"asset_symbol": "USD", "balance": "64.37"}]),
            margined_positions=AsyncMock(return_value=[]),
        ),
    )
    monkeypatch.setattr(portfolio_services, "public_btc_option_tickers", fail_option_tickers)
    monkeypatch.setattr(portfolio_services, "public_btc_spot", AsyncMock(return_value=48150.0))
    monkeypatch.setattr(portfolio_services, "_LAST_SNAP_TS", {})
    monkeypatch.setattr(portfolio_services, "_LAST_SEEN_POSITION_SYMS", {})

    class FakeDb:
        def __init__(self):
            self.added = []

        async def scalar(self, _stmt):
            return None

        def add(self, row):
            self.added.append(row)

        async def flush(self):
            return None

    db = FakeDb()
    snap = asyncio.run(portfolio_services.capture_active_snapshot(db, SimpleNamespace(id=2), force=True))
    assert ticker_calls == 0
    assert snap is not None and snap["positions_count"] == 0
