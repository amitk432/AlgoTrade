from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Backtest(Base):
    __tablename__ = "backtests"
    id: Mapped[int] = mapped_column(primary_key=True)
    strategy_id: Mapped[int]
    symbol: Mapped[str]
    return_pct: Mapped[float]
    drawdown_pct: Mapped[float]
