from datetime import UTC, datetime

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def utcnow() -> datetime:
    return datetime.now(UTC)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    token_digest: Mapped[str | None] = mapped_column(String(128), unique=True, nullable=True)
    email: Mapped[str | None] = mapped_column(String(320), unique=True, nullable=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(String(512), nullable=True)
    google_sub: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    supabase_uid: Mapped[str | None] = mapped_column(String(255), unique=True, nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata", nullable=False)
    preferred_currency: Mapped[str] = mapped_column(String(8), default="USD", nullable=False)
    default_lot_size: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    default_capital_usd: Mapped[str] = mapped_column(String(32), default="100", nullable=False)
    default_leverage: Mapped[int] = mapped_column(Integer, default=50, server_default="50", nullable=False)
    default_margin_mode: Mapped[str] = mapped_column(String(16), default="portfolio", server_default="portfolio", nullable=False)
    default_expiry_mode: Mapped[str] = mapped_column(String(16), default="daily", server_default="daily", nullable=False)
    default_entry_time_ist: Mapped[str] = mapped_column(String(5), default="23:00", server_default="23:00", nullable=False)
    default_exit_time_ist: Mapped[str] = mapped_column(String(5), default="09:00", server_default="09:00", nullable=False)
    default_fee_bps: Mapped[str] = mapped_column(String(16), default="1.5", server_default="1.5", nullable=False)
    default_stop_loss_usd: Mapped[str] = mapped_column(String(32), default="30", nullable=False)
    default_take_profit_usd: Mapped[str] = mapped_column(String(32), default="30", nullable=False)
    default_stop_loss: Mapped[dict[str, str] | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    default_take_profit: Mapped[dict[str, str] | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    delta_key_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    delta_key_hint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # read_only | close_only | live — app-side permission for using the Delta key; never defaults to live.
    trading_mode: Mapped[str] = mapped_column(String(16), default="close_only", server_default="close_only", nullable=False)
    balance_protection_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    balance_protection_max_loss_usd: Mapped[str] = mapped_column(String(32), default="50", nullable=False)
    balance_protection_max_loss_unit: Mapped[str] = mapped_column(String(16), default="usd", server_default="usd", nullable=False)
    balance_protection_breakeven_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    balance_protection_breakeven_activation_usd: Mapped[str] = mapped_column(String(32), default="20", server_default="20", nullable=False)
    balance_protection_breakeven_unit: Mapped[str] = mapped_column(String(16), default="percent", server_default="percent", nullable=False)
    balance_protection_breakeven_profit_usd: Mapped[str] = mapped_column(String(32), default="1", server_default="1", nullable=False)
    balance_protection_trailing_enabled: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    balance_protection_trail_activation_usd: Mapped[str] = mapped_column(String(32), default="20", server_default="20", nullable=False)
    balance_protection_trail_activate_unit: Mapped[str] = mapped_column(String(16), default="percent", server_default="percent", nullable=False)
    balance_protection_trail_offset_usd: Mapped[str] = mapped_column(String(32), default="50", server_default="50", nullable=False)
    balance_protection_trail_offset_unit: Mapped[str] = mapped_column(String(16), default="percent", server_default="percent", nullable=False)
    balance_protection_peak_pnl_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    balance_protection_locked_floor_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    # symbol:size set the peak/floor belong to; a different set starts a fresh trailing cycle
    balance_protection_position_key: Mapped[str | None] = mapped_column(String(512), nullable=True)
    balance_protection_last_triggered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    balance_protection_last_reason: Mapped[str | None] = mapped_column(String(512), nullable=True)
    nvidia_nim_key_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    nvidia_nim_key_hint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    nvidia_nim_model: Mapped[str | None] = mapped_column(String(160), nullable=True)
    smtp_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    smtp_host: Mapped[str | None] = mapped_column(String(255), nullable=True)
    smtp_port: Mapped[int] = mapped_column(Integer, default=587, nullable=False)
    smtp_user: Mapped[str | None] = mapped_column(String(255), nullable=True)
    smtp_password_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    smtp_from: Mapped[str | None] = mapped_column(String(255), nullable=True)
    smtp_to: Mapped[str | None] = mapped_column(String(255), nullable=True)
    smtp_use_tls: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    digest_email_enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    digest_interval_minutes: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    digest_time_ist: Mapped[str] = mapped_column(String(5), default="09:00", server_default="09:00", nullable=False)
    digest_last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    operator_token_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    role: Mapped[str] = mapped_column(String(32), default="user", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)


class UserSession(Base):
    __tablename__ = "user_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_digest: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    label: Mapped[str | None] = mapped_column(String(128), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class EmailOtp(Base):
    __tablename__ = "email_otps"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(320), nullable=False, index=True)
    purpose: Mapped[str] = mapped_column(String(32), nullable=False)
    code_digest: Mapped[str] = mapped_column(String(128), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)


class AuditEvent(Base):
    """Append-only record of security/trading-relevant changes (permission changes, etc.). Never holds secrets."""

    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    owner_key: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    detail: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, nullable=False)
