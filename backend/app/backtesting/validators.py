from app.core.exceptions import InsufficientHistory


def validate(bars):
    if len(bars) < 21:
        raise InsufficientHistory("At least 21 hourly bars are required")
    if any(b["open"] <= 0 or b["close"] <= 0 for b in bars):
        raise ValueError("Prices must be positive")
