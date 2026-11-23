from dataclasses import dataclass

from app.backtesting.metrics import drawdown


@dataclass
class Portfolio:
    equity: float = 1.0
    peak: float = 1.0
    worst: float = 0.0

    def apply(self, change):
        self.equity *= 1 + change
        self.peak = max(self.peak, self.equity)
        self.worst = max(self.worst, drawdown(self.peak, self.equity))
