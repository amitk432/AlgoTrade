import json
import sys
from pathlib import Path

import pytest
from app.schemas.backtest_schemas import StraddleSummaryRequest
from pydantic import ValidationError

MATRIX_GEN_DIR = Path(__file__).resolve().parents[3] / "backtest-matrix" / "generators"
sys.path.insert(0, str(MATRIX_GEN_DIR))
from generate_matrix import generate_catalog  # noqa: E402


@pytest.mark.backtest_matrix
@pytest.mark.regression
def test_all_4032_matrix_cases_match_straddle_summary_validation():
    """Verify 100% of the 4,032 generated cases match StraddleSummaryRequest business rules."""
    cases, _ = generate_catalog()
    for c in cases:
        payload = json.loads(c["payload_json"])
        if c["business_validity"] == "valid":
            StraddleSummaryRequest(**payload)
        else:
            with pytest.raises(ValidationError):
                StraddleSummaryRequest(**payload)


@pytest.mark.boundary
@pytest.mark.regression
@pytest.mark.parametrize(
    ("exit_time", "expected_valid"),
    [("17:29", True), ("17:30", True), ("17:31", False)],
)
def test_expiry_boundary_1729_1730_1731(exit_time, expected_valid):
    payload = {
        "start_date": "2025-11-01",
        "end_date": "2025-11-07",
        "entry_time": "10:00",
        "exit_time": exit_time,
        "weekdays": [0],
        "lot_size": 100,
    }
    if expected_valid:
        StraddleSummaryRequest(**payload)
    else:
        with pytest.raises(ValidationError):
            StraddleSummaryRequest(**payload)
