import math


def price_of(ticker):
    price = float(ticker["mark_price"])
    if not math.isfinite(price) or price <= 0:
        raise ValueError("Invalid exchange price")
    return price
