from decimal import Decimal


def notional(price, quantity):
    return Decimal(str(price)) * Decimal(str(quantity))
