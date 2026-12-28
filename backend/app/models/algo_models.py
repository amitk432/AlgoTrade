from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class AlgoStrategy(Base):
    __tablename__ = "algo_strategies"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Stable backend-only identity (UUID4). Never serialized to the frontend; the API keeps using `id`.
    strategy_uid: Mapped[str] = mapped_column(
        String(36), unique=True, nullable=False, default=lambda: str(uuid4())
    )
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    strategy_type: Mapped[str] = mapped_column(String(64), default="btc_atm_straddle", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    execution_mode: Mapped[str] = mapped_column(String(16), default="paper", nullable=False)
    symbol: Mapped[str] = mapped_column(String(32), default="BTC", nullable=False)
    call_moneyness: Mapped[str] = mapped_column(String(8), default="atm", nullable=False)
    put_moneyness: Mapped[str] = mapped_column(String(8), default="atm", nullable=False)
    expiry_mode: Mapped[str] = mapped_column(String(24), default="daily", nullable=False)
    entry_time_ist: Mapped[str] = mapped_column(String(8), default="21:30", nullable=False)
    exit_time_ist: Mapped[str] = mapped_column(String(8), default="17:20", nullable=False)
    exit_next_day: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    active_days_json: Mapped[str] = mapped_column(String(64), default="[0,1,2,3,4,5,6]", nullable=False)
    lots_per_leg: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    sizing_mode: Mapped[str] = mapped_column(String(16), default="fixed", server_default="fixed", nullable=False)
    capital_allocation_pct: Mapped[float | None] = mapped_column(Float, nullable=True, default=75.0)
    margin_buffer_pct: Mapped[float] = mapped_column(Float, default=5.0, server_default="5", nullable=False)
    virtual_capital_usd: Mapped[float | None] = mapped_column(Float, nullable=True, default=1000.0)
    capital_ceiling_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    max_total_lots: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_sl_risk_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    clamp_to_bid_depth: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    normalize_lots_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    total_lots: Mapped[int | None] = mapped_column(Integer, nullable=True)
    normalize_price_source: Mapped[str] = mapped_column(String(16), default="mark", nullable=False)
    leverage: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    # NULL = Auto (Delta max per leg). Copied from user's Profile cap ONLY when creating a new algo.
    max_leverage_cap: Mapped[int | None] = mapped_column(Integer, nullable=True)
    sideways_filter_enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    max_spot_move_pct: Mapped[float] = mapped_column(Float, default=1.2, nullable=False)
    prem_diff_filter_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    max_prem_diff_pct: Mapped[float] = mapped_column(Float, default=10.0, nullable=False)
    prem_diff_scan_before_minutes: Mapped[int] = mapped_column(Integer, default=30, nullable=False)
    prem_diff_enter_on_timeout: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    prem_diff_price_source: Mapped[str] = mapped_column(String(16), default="mark", nullable=False)
    combined_prem_filter_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    min_combined_premium_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    max_combined_premium_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    combined_stop_loss_usd: Mapped[float] = mapped_column(Float, default=50.0, nullable=False)
    combined_sl_unit: Mapped[str] = mapped_column(String(16), default="usd", nullable=False)
    combined_take_profit_usd: Mapped[float] = mapped_column(Float, default=60.0, nullable=False)
    combined_tp_unit: Mapped[str] = mapped_column(String(16), default="usd", nullable=False)
    trailing_sl_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    trailing_sl_activate_usd: Mapped[float] = mapped_column(Float, default=20.0, nullable=False)
    trailing_activate_unit: Mapped[str] = mapped_column(String(16), default="usd", nullable=False)
    trailing_sl_offset_usd: Mapped[float] = mapped_column(Float, default=10.0, nullable=False)
    trailing_offset_unit: Mapped[str] = mapped_column(String(16), default="usd", nullable=False)
    disable_tp_on_trailing: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    breakeven_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    move_sl_to_breakeven_usd: Mapped[float] = mapped_column(Float, default=10.0, nullable=False)
    breakeven_unit: Mapped[str] = mapped_column(String(16), default="usd", nullable=False)
    breakeven_buffer_usd: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    trailing_peak_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    trailing_floor_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    last_entered_date_ist: Mapped[str | None] = mapped_column(String(16), nullable=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_message: Mapped[str | None] = mapped_column(String(512), nullable=True)
    total_runs: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    total_pnl_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)
    # Last create/edit by the user (updated_at also moves on every engine run); orders the saved-algos list.
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=True)


class AlgoExecutionLog(Base):
    __tablename__ = "algo_execution_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    # trade_uid of the cycle this event belongs to; empty for events with no trade (skips, edits).
    trade_uid: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    algo_id: Mapped[int] = mapped_column(ForeignKey("algo_strategies.id", ondelete="CASCADE"), nullable=False, index=True)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    mode: Mapped[str] = mapped_column(String(16), default="paper", nullable=False)
    btc_spot_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    combined_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    details: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)


class AlgoTradeCycle(Base):
    __tablename__ = "algo_trade_cycles"

    id: Mapped[int] = mapped_column(primary_key=True)
    # Backend-only identity of the executed trade (UUID4), paper and live. Never serialized to the frontend.
    trade_uid: Mapped[str] = mapped_column(
        String(36), unique=True, nullable=False, default=lambda: str(uuid4())
    )
    algo_id: Mapped[int] = mapped_column(ForeignKey("algo_strategies.id", ondelete="CASCADE"), nullable=False, index=True)
    algo_name: Mapped[str] = mapped_column(String(120), nullable=False)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    mode: Mapped[str] = mapped_column(String(16), default="paper", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="open", nullable=False)
    leverage: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    entry_time_utc: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False, index=True)
    exit_time_utc: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    entry_spot_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    exit_spot_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    starting_capital_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    ending_capital_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    capital_return_pct: Mapped[float | None] = mapped_column(Float, nullable=True)
    call_symbol: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    put_symbol: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    lots_per_leg: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    call_lots: Mapped[int | None] = mapped_column(Integer, nullable=True)
    put_lots: Mapped[int | None] = mapped_column(Integer, nullable=True)
    entry_combined_premium_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    exit_combined_premium_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    orders_json: Mapped[str] = mapped_column(Text, default="[]", nullable=False)
    gross_pnl_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    fees_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    net_pnl_usd: Mapped[float] = mapped_column(Float, default=0.0, nullable=False)
    peak_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    close_reason: Mapped[str | None] = mapped_column(String(256), nullable=True)
    exit_thresholds: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    # The algo's rules when this trade opened. Written once, so later edits to the algo never change it.
    entry_settings: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), nullable=True)
