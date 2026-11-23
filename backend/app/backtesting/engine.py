from app.backtesting.execution_simulator import intrabar_return
from app.backtesting.portfolio import Portfolio
from app.backtesting.reports import percentages
from app.backtesting.validators import validate
from app.strategies.strategy_registry import signals


def simulate(bars, kind):
    validate(bars)
    portfolio = Portfolio()
    strategy = signals[kind]
    for i in range(20, len(bars)):
        if strategy([b["close"] for b in bars[i - 20 : i]]):
            portfolio.apply(intrabar_return(bars[i]))
    return percentages(portfolio)
