import json
from decimal import Decimal as D
from pathlib import Path

import pytest
from app.services.finance_math import mark_pnl, option_fee_per_btc
from hypothesis import given
from hypothesis import strategies as st
from oracle import decimal_option_fee

GOLDEN = json.loads((Path(__file__).parent / "option_fee_golden.json").read_text())


@pytest.mark.financial_accuracy
@pytest.mark.case("TC-FEE-001", "BR-FEE-01", "P0")
@pytest.mark.parametrize("row", GOLDEN, ids=[row["case"] for row in GOLDEN])
def test_option_fee_goldens(row):
    spot, premium, rate, expected = (D(row[key]) for key in ("spot", "premium", "rate", "expected"))
    assert decimal_option_fee(spot, premium, rate) == expected
    actual = D(str(option_fee_per_btc(float(spot), float(premium), float(rate))))
    absolute = abs(actual - expected)
    relative_percent = absolute / expected * 100 if expected else None
    assert absolute <= D("0.0000000001"), (
        f"spot={spot}, premium={premium}, rate={rate}, expected={expected}, actual={actual}, "
        f"absolute_error={absolute}, percentage_error={relative_percent}"
    )


@pytest.mark.financial_accuracy
@pytest.mark.case("TC-FEE-002", "BR-FEE-01", "P0")
@given(spot=st.integers(0, 200_000), premium=st.integers(0, 10_000))
def test_option_fee_is_nonnegative_and_bounded_by_premium(spot, premium):
    actual = D(str(option_fee_per_btc(spot, premium)))
    assert D(0) <= actual <= D(premium) * D("0.0413") + D("1e-10")
    assert abs(actual - decimal_option_fee(D(spot), D(premium))) <= D("1e-10")


@pytest.mark.financial_accuracy
@pytest.mark.case("TC-UPNL-001", "NFR-1", "P0")
@given(entry=st.integers(0, 20_000), exit_=st.integers(0, 20_000), size=st.integers(-500, 500))
def test_signed_option_pnl_reconciles_with_open_and_close_cashflows(entry, exit_, size):
    contracts = D(size) / D(1000)
    expected = -D(entry) * contracts + D(exit_) * contracts
    assert D(str(mark_pnl(entry, exit_, size))) == expected
    assert mark_pnl(entry, exit_, 0) == 0
    assert mark_pnl(entry, exit_, -size) == -mark_pnl(entry, exit_, size)
