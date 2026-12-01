from datetime import UTC, datetime

from sqlalchemy import DateTime, Float, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class JournalEntry(Base):
    __tablename__ = "trading_journal_entries"

    id: Mapped[int] = mapped_column(primary_key=True)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    trade_date: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    symbol: Mapped[str] = mapped_column(String(64), default="BTC-STRADDLE", nullable=False)
    direction: Mapped[str] = mapped_column(String(16), default="short", nullable=False)
    strategy_tag: Mapped[str] = mapped_column(String(64), default="atm_straddle", nullable=False)
    mistake_tag: Mapped[str] = mapped_column(String(64), default="none", nullable=False)
    pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    entry_rationale: Mapped[str] = mapped_column(Text, default="", nullable=False)
    exit_rationale: Mapped[str] = mapped_column(Text, default="", nullable=False)
    lessons_learned: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
