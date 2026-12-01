import gzip
from json import dumps

from app.services.quant_research import (
    build_parameter_heatmap,
    run_monte_carlo,
    run_walk_forward,
)


def test_monte_carlo_and_walk_forward_deterministic():
    pnls = [4.0, -2.0, 5.0, 3.0, -1.5, 6.0, 2.5, -3.0, 4.5, 1.5, -1.0, 3.5]
    mc1 = run_monte_carlo(pnls, initial_capital=100.0, simulations=200, seed=42)
    mc2 = run_monte_carlo(pnls, initial_capital=100.0, simulations=200, seed=42)
    assert mc1["equity_percentiles"] == mc2["equity_percentiles"]
    assert mc1["simulations"] == 200
    assert mc1["return_pct_percentiles"]["p5"] <= mc1["return_pct_percentiles"]["p50"] <= mc1["return_pct_percentiles"]["p95"]

    wf = run_walk_forward(pnls, initial_capital=100.0, folds=3, in_sample_ratio=0.7)
    assert len(wf["folds"]) == 3
    assert wf["positive_oos_folds"] >= 1


def test_build_parameter_heatmap(tmp_path):
    gz_path = tmp_path / "runs.jsonl.gz"
    rows = [
        {"entry_time": "21:30", "exit_time": "17:20", "return_pct": 12.0},
        {"entry_time": "21:30", "exit_time": "17:20", "return_pct": 16.0},
        {"entry_time": "22:00", "exit_time": "17:20", "return_pct": 20.0},
    ]
    with gzip.open(gz_path, "wt", encoding="utf-8") as fh:
        for r in rows:
            fh.write(dumps(r) + "\n")

    hm = build_parameter_heatmap(gz_path, "entry_time", "exit_time", "return_pct")
    assert hm["x_values"] == ["21:30", "22:00"]
    assert hm["y_values"] == ["17:20"]
    by_x = {c["x"]: c["value"] for c in hm["cells"]}
    assert by_x["21:30"] == 14.0
    assert by_x["22:00"] == 20.0
