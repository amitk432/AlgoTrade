from datetime import UTC, date, datetime

from sqlalchemy import (
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Backtest(Base):
    __tablename__ = "backtests"

    id: Mapped[int] = mapped_column(primary_key=True)
    backtest_code: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    mode: Mapped[str] = mapped_column(String(16), default="manual", server_default="manual", nullable=False)
    params_hash: Mapped[str | None] = mapped_column(String(64), index=True, nullable=True)
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    strategy_id: Mapped[int] = mapped_column(Integer, default=1, server_default="1", nullable=False)
    symbol: Mapped[str] = mapped_column(String(32), default="BTCUSD", server_default="BTCUSD", nullable=False)
    title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    params_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    result_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    runs_gz: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True)
    return_pct: Mapped[float] = mapped_column(Float, default=0.0, server_default="0", nullable=False)
    drawdown_pct: Mapped[float] = mapped_column(Float, default=0.0, server_default="0", nullable=False)
    net_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    trades_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
        nullable=False,
    )


class BacktestTimeline(Base):
    __tablename__ = "backtest_timelines"

    backtest_id: Mapped[int] = mapped_column(ForeignKey("backtests.id", ondelete="CASCADE"), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    bars_gz: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
