"""Private MT5 account connections and broker-observed market bars."""

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Mt5Connection(Base):
    __tablename__ = "mt5_connections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=True
    )
    broker: Mapped[str] = mapped_column(String(80))
    server: Mapped[str] = mapped_column(String(128))
    login_hint: Mapped[str] = mapped_column(String(24))
    credentials_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    token_hash: Mapped[str | None] = mapped_column(
        String(64), unique=True, nullable=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    symbols: Mapped[list] = mapped_column(JSON)
    timeframe: Mapped[str] = mapped_column(String(4))
    history_days: Mapped[int] = mapped_column(Integer)
    cursor: Mapped[dict] = mapped_column(JSON, default=dict)
    market: Mapped[dict] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(24), default="awaiting_connector")
    error_code: Mapped[str | None] = mapped_column(String(40), nullable=True)
    last_seen: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    created_at: Mapped[int] = mapped_column(BigInteger)


class Mt5MarketBar(Base):
    __tablename__ = "mt5_market_bars"

    connection_id: Mapped[str] = mapped_column(
        ForeignKey("mt5_connections.id", ondelete="CASCADE"), primary_key=True
    )
    symbol: Mapped[str] = mapped_column(String(32), primary_key=True)
    timeframe: Mapped[str] = mapped_column(String(4), primary_key=True)
    time: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    open: Mapped[float] = mapped_column(Float)
    high: Mapped[float] = mapped_column(Float)
    low: Mapped[float] = mapped_column(Float)
    close: Mapped[float] = mapped_column(Float)
    tick_volume: Mapped[int] = mapped_column(BigInteger)
    spread: Mapped[int] = mapped_column(BigInteger)
    real_volume: Mapped[int] = mapped_column(BigInteger)


class Mt5Algo(Base):
    __tablename__ = "mt5_algos"
    __table_args__ = (
        UniqueConstraint(
            "connection_id", "symbol", "mode", name="uq_mt5_algo_symbol_mode"
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    connection_id: Mapped[str] = mapped_column(
        ForeignKey("mt5_connections.id", ondelete="CASCADE"), index=True
    )
    symbol: Mapped[str] = mapped_column(String(32))
    name: Mapped[str] = mapped_column(String(80))
    mode: Mapped[str] = mapped_column(String(8))
    magic: Mapped[int] = mapped_column(BigInteger, unique=True)
    config: Mapped[dict] = mapped_column(JSON)
    active: Mapped[bool] = mapped_column(Boolean, default=False)
    last_bar: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    paper_cash: Mapped[str] = mapped_column(String(48))
    position: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    reconcile_state: Mapped[str] = mapped_column(String(24), default="unknown")
    reconciled_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    error_code: Mapped[str | None] = mapped_column(String(48), nullable=True)
    created_at: Mapped[int] = mapped_column(BigInteger)


class Mt5Intent(Base):
    __tablename__ = "mt5_intents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    algo_id: Mapped[str] = mapped_column(
        ForeignKey("mt5_algos.id", ondelete="CASCADE"), index=True
    )
    action: Mapped[str] = mapped_column(String(16))
    signal_time: Mapped[int] = mapped_column(BigInteger)
    created_at: Mapped[int] = mapped_column(BigInteger)
    expires_at: Mapped[int] = mapped_column(BigInteger)
    manual: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String(16), default="queued")
    claimed_at: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    claim_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class Mt5AlgoEvent(Base):
    __tablename__ = "mt5_algo_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    algo_id: Mapped[str] = mapped_column(
        ForeignKey("mt5_algos.id", ondelete="CASCADE"), index=True
    )
    time: Mapped[int] = mapped_column(BigInteger)
    kind: Mapped[str] = mapped_column(String(32))
    payload: Mapped[dict] = mapped_column(JSON)
