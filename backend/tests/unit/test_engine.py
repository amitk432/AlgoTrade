from app.backtesting.engine import simulate


def test_flat_market():
    assert simulate([{"open": 100, "close": 100}] * 40, "moving_average") == (0, 0)
