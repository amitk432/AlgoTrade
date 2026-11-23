from statistics import fmean


def sma(values, period):
    if len(values) < period or period < 1:
        raise ValueError("Invalid moving average period")
    return fmean(values[-period:])
