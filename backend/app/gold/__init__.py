"""Gold (XAUT) research, data, backtesting and paper-trading module.

Separate from the BTC options code paths on purpose: a linear perpetual has no strikes, expiries or premiums,
so nothing here reuses BTC option assumptions (multiplier, settlement, fees).
"""
