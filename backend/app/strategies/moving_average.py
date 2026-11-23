from app.strategies.indicators import sma


def signal(closes):
    return int(sma(closes, 5) > sma(closes, 20))
