from fastapi import HTTPException

from app.core.constants import PAPER_NOTIONAL_LIMIT
from app.utils.calculation_utils import notional


def check(quantity, price):
    if not 0 < notional(price, quantity) <= PAPER_NOTIONAL_LIMIT:
        raise HTTPException(422, "Order exceeds the paper notional limit")
