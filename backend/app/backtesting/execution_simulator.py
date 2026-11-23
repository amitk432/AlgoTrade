def intrabar_return(bar, round_trip_fee=0.001):
    return bar["close"] / bar["open"] * (1 - round_trip_fee) - 1
