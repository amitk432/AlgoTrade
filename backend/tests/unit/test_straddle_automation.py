from decimal import Decimal

from app.backtesting.automation import automation_plan, clock_grid_for
from app.schemas.backtest_schemas import (
    StraddleAutomationGrid,
    StraddleAutomationRequest,
)
from app.strategies.btc_atm_straddle import StraddleRules, trades_at_exits
from scripts.sweep_straddle import label


def test_matching_expiry_clocks_expand_to_a_full_day():
    grid = StraddleAutomationGrid()
    entries, exits = clock_grid_for(grid)
    assert [label(i) for i in entries[:2]] == ["17:30", "17:35"]
    assert [label(i) for i in exits[:2]] == ["17:35", "17:40"]
    assert exits[-1] == 1440
    assert automation_plan(grid) == {
        "entry_slots": 288,
        "exit_slots": 288,
        "time_pairs": 41_616,
        "configurations": 41_616,
    }
    single = grid.model_copy(
        update={"entry_single_time": True, "exit_single_time": True}
    )
    assert automation_plan(single)["configurations"] == 1


def test_entry_interval_starts_at_the_window_boundary_and_crosses_midnight():
    request = StraddleAutomationRequest(
        start_date="2026-10-01",
        end_date="2026-10-02",
        entry_from="23:52",
        entry_to="00:25",
        step=10,
        exit_from="07:00",
        exit_to="07:20",
        exit_step=15,
    )
    entries, exits = clock_grid_for(request)
    assert list(map(label, entries)) == ["23:52", "00:02", "00:12", "00:22"]
    assert list(map(label, exits)) == ["07:00", "07:15"]
    entries, _ = clock_grid_for(
        request.model_copy(
            update={"entry_from": "17:25", "entry_to": "17:40", "step": 5}
        )
    )
    assert list(map(label, entries)) == ["17:25", "17:30", "17:35", "17:40"]


def test_scheduled_exits_and_an_earlier_stop_share_the_same_tick_path():
    rules = StraddleRules(stop_loss={"value": 10, "unit": "points"})
    quotes = [(5, Decimal(61), Decimal(40)), (8, Decimal(72), Decimal(40))]
    results = list(
        trades_at_exits(Decimal(60), Decimal(40), {5, 10, 15}, quotes, rules)
    )
    assert [(trade.exit_at, trade.reason, trade.pnl_points) for trade in results] == [
        (5, "scheduled_exit", -1),
        (8, "stop_loss", -12),
    ]


def test_single_exit_window_sweep_does_not_include_exit_clock_as_24h_entry():
    request = StraddleAutomationRequest(
        start_date="2026-10-01",
        end_date="2026-10-02",
        entry_from="09:00",
        entry_to="17:30",
        exit_from="17:30",
        exit_to="17:30",
        exit_single_time=True,
        step=15,
    )
    entries, exits = clock_grid_for(request)
    assert list(map(label, entries[:3])) == ["09:00", "09:15", "09:30"]
    assert list(map(label, entries[-2:])) == ["17:00", "17:15"]
    assert "17:30" not in list(map(label, entries))
    assert list(map(label, exits)) == ["17:30"]
    assert automation_plan(request)["configurations"] == 34


def test_sensible_backtest_code_and_params_hash():
    from app.repositories.backtest_repository import (
        compute_params_hash,
        generate_backtest_code,
    )

    p1 = {"start_date": "2020-02-04", "end_date": "2026-11-28", "entry_time": "21:30", "lot_size": 100}
    h1 = compute_params_hash("manual", p1, data_end="2026-11-28")
    code1 = generate_backtest_code("manual", p1, h1)
    assert code1.startswith("MAN-04Feb20-28Nov26-2130-L100-")
    assert len(code1.split("-")[-1]) == 4

    p2 = {"start_date": "2026-01-01", "end_date": "2026-11-28", "entry_from": "09:00", "exit_from": "17:30", "step": 15}
    h2 = compute_params_hash("automation", p2, data_end="2026-11-28")
    code2 = generate_backtest_code("automation", p2, h2)
    assert code2.startswith("AUTO-01Jan26-28Nov26-0900to1730-15m-")
