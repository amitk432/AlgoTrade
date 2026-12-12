from decimal import Decimal

import pytest

from app.services.finance_math import option_fee_per_btc
from app.services.portfolio_services import _estimate_positions_roundtrip_fee_usd
from app.strategies.btc_atm_straddle import straddle_cost_points


def test_option_fee_rate_cap_gst_and_unknown_spot():
    # Delta India: 1 bp of 100k = 10, under the 3.5% cap of 500 (17.5) -> 10 * 1.18
    assert option_fee_per_btc(100_000, 500) == pytest.approx(11.8)
    # cheap option: 3.5% of 20 = 0.7 caps the 10 -> 0.7 * 1.18
    assert option_fee_per_btc(100_000, 20) == pytest.approx(0.826)
    # unknown spot charges the cap, never a guessed spot
    assert option_fee_per_btc(0, 500) == pytest.approx(20.65)
    assert option_fee_per_btc(100_000, 0) == 0


def test_live_estimate_prefers_product_rate():
    pos = {"symbol": "C-BTC-100000-051226", "contract_type": "call_options", "size": -100,
           "contract_value": 0.001, "entry_price": 500, "mark_price": 500, "spot_price": 100_000}
    default = _estimate_positions_roundtrip_fee_usd([pos])
    assert default == pytest.approx(2 * 11.8 * 0.1)
    assert _estimate_positions_roundtrip_fee_usd([{**pos, "taker_fee_rate": 0.00015}]) == pytest.approx(2 * 17.7 * 0.1)


def test_backtest_and_live_fees_match():
    spot, prices = 100_000, (500, 400, 300, 200)
    backtest = straddle_cost_points(Decimal(spot), *(Decimal(p) for p in prices), fee_bps=Decimal(1))
    live = sum(option_fee_per_btc(spot, p) for p in prices)
    assert float(backtest) == pytest.approx(live)
