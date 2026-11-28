from dataclasses import dataclass


@dataclass
class Portfolio:
    equity: float = 1.0
    peak: float = 1.0
    worst: float = 0.0

    def apply(self, change):
        self.equity *= 1 + change
        self.peak = max(self.peak, self.equity)
        drawdown = (self.peak - self.equity) / self.peak if self.peak > 0 else 0.0
        self.worst = max(self.worst, drawdown)
