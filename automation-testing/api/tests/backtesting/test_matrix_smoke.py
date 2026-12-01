import sys
from collections import Counter
from pathlib import Path

import pytest
from app.schemas.backtest_schemas import StraddleSummaryRequest
from pydantic import ValidationError

MATRIX_GEN_DIR = Path(__file__).resolve().parents[3] / "backtest-matrix" / "generators"
sys.path.insert(0, str(MATRIX_GEN_DIR))
from generate_matrix import generate_catalog  # noqa: E402


@pytest.mark.backtest_matrix
@pytest.mark.smoke
def test_matrix_generator_exact_4032_counts_and_reconciliation():
    cases, manifest = generate_catalog()
    assert len(cases) == 4032
    assert manifest["counts"]["total_raw"] == 4032
    assert manifest["counts"]["same_day"] == 1932
    assert manifest["counts"]["equal_time"] == 168
    assert manifest["counts"]["reverse_time"] == 1932
    assert manifest["counts"]["valid"] == 1932
    assert manifest["counts"]["negative"] == 2100

    by_day = Counter(c["weekday"] for c in cases)
    assert all(count == 576 for count in by_day.values())
    assert len(by_day) == 7

    by_entry = Counter(c["entry_time"] for c in cases)
    assert all(count == 168 for count in by_entry.values())
    assert len(by_entry) == 24

    by_exit = Counter(c["exit_time"] for c in cases)
    assert all(count == 168 for count in by_exit.values())
    assert len(by_exit) == 24

    by_pair = Counter((c["entry_time"], c["exit_time"]) for c in cases)
    assert all(count == 7 for count in by_pair.values())
    assert len(by_pair) == 576


@pytest.mark.backtest_matrix
def test_matrix_classification_matches_production_pydantic_validator():
    import json

    cases, _ = generate_catalog()
    # Sample representative cases across every weekday & chronological category
    samples = [
        "BT-MATRIX-MON-E0000-X0100",
        "BT-MATRIX-MON-E0900-X1700",
        "BT-MATRIX-TUE-E1000-X1500",
        "BT-MATRIX-WED-E1400-X1600",
        "BT-MATRIX-THU-E1700-X1800",
        "BT-MATRIX-FRI-E2300-X0100",
        "BT-MATRIX-SAT-E1200-X1200",
        "BT-MATRIX-SUN-E0000-X2300",
        "BT-MATRIX-SUN-E2300-X0000",
    ]
    by_id = {c["test_case_id"]: c for c in cases}
    for cid in samples:
        c = by_id[cid]
        payload = json.loads(c["payload_json"])
        if c["business_validity"] == "valid":
            req = StraddleSummaryRequest(**payload)
            assert req.lot_size == 100
        else:
            with pytest.raises(ValidationError):
                StraddleSummaryRequest(**payload)
