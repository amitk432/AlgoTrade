from datetime import UTC, date, datetime
from uuid import uuid4

from sqlalchemy import (
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class PortfolioDailySnapshot(Base):
    __tablename__ = "portfolio_daily_snapshots"
    __table_args__ = (
        UniqueConstraint("owner_key", "snapshot_date", name="uq_portfolio_daily_owner_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    snapshot_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    opening_balance_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    closing_balance_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    deposits_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    trading_cashflow_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    settlements_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    gross_realized_pnl_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    fees_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    net_realized_pnl_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    trade_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    wins: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    losses: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    trades_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class ActiveTradeSnapshot(Base):
    __tablename__ = "active_trade_snapshots"
    __table_args__ = (Index("ix_active_trade_snapshots_owner_sampled", "owner_key", "sampled_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    sampled_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    trade_date_ist: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    total_balance_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    total_unrealized_pnl_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    realized_today_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    net_delta: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    btc_spot_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    positions_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    positions_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)


class LiveOptionCandle1m(Base):
    __tablename__ = "live_option_candles_1m"
    __table_args__ = (
        UniqueConstraint("symbol", "candle_type", "time_utc", name="uq_live_candle_sym_type_ts"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    expiry: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    symbol: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    side: Mapped[str] = mapped_column(String(4), nullable=False)
    strike: Mapped[float] = mapped_column(Float, nullable=False)
    candle_type: Mapped[str] = mapped_column(String(16), default="mark", nullable=False)
    time_utc: Mapped[datetime] = mapped_column(DateTime(timezone=False), nullable=False, index=True)
    open: Mapped[float] = mapped_column(Float, nullable=False)
    close: Mapped[float] = mapped_column(Float, nullable=False)
    spot_close: Mapped[float | None] = mapped_column(Float, nullable=True)


class DeltaTradeRecord(Base):
    __tablename__ = "delta_trade_records"
    __table_args__ = (
        UniqueConstraint("owner_key", "delta_order_id", name="uq_delta_trade_owner_order"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    # Backend-only UUID4 per exchange order, including orders placed in the Delta app. Kept across re-syncs.
    trade_uid: Mapped[str] = mapped_column(
        String(36), unique=True, nullable=False, default=lambda: str(uuid4())
    )
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    delta_order_id: Mapped[str] = mapped_column(String(64), nullable=False)
    symbol: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    contract_type: Mapped[str] = mapped_column(String(32), default="options", nullable=False)
    side: Mapped[str] = mapped_column(String(16), nullable=False)
    order_type: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    source: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    state: Mapped[str] = mapped_column(String(32), default="closed", nullable=False)
    size: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    fill_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    cashflow_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    gross_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    fees_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    net_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    trade_time_utc: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    trade_date_ist: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    raw_json: Mapped[str] = mapped_column(Text, default="{}", nullable=False)
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
