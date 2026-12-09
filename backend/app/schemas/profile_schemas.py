from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, SecretStr, field_validator, model_validator

from app.strategies.btc_atm_straddle import PremiumThreshold


class ProfileUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    avatar_url: str | None = Field(default=None, max_length=1024)
    timezone: str | None = Field(default=None, min_length=2, max_length=64)
    preferred_currency: Literal["INR", "USD"] | None = None
    default_lot_size: int | None = Field(default=None, ge=1, le=1_000_000)
    default_capital_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    default_leverage: int | None = Field(default=None, ge=1, le=200)
    default_margin_mode: Literal["portfolio", "cross", "isolated"] | None = None
    default_expiry_mode: Literal["daily", "weekly"] | None = None
    default_entry_time_ist: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    default_exit_time_ist: str | None = Field(default=None, pattern=r"^\d{2}:\d{2}$")
    default_fee_bps: Decimal | None = Field(default=None, ge=0, le=100)
    default_stop_loss_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    default_take_profit_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)

    default_stop_loss: PremiumThreshold | None = None
    default_take_profit: PremiumThreshold | None = None
    balance_protection_enabled: bool | None = None
    balance_protection_max_loss_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    balance_protection_max_loss_unit: Literal["usd", "percent"] | None = None
    balance_protection_breakeven_enabled: bool | None = None
    balance_protection_breakeven_activation_usd: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    balance_protection_breakeven_unit: Literal["usd", "percent"] | None = None
    balance_protection_breakeven_profit_usd: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    balance_protection_trailing_enabled: bool | None = None
    balance_protection_trail_activation_usd: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    balance_protection_trail_activate_unit: Literal["usd", "percent"] | None = None
    balance_protection_trail_offset_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    balance_protection_trail_offset_unit: Literal["usd", "percent"] | None = None

    @model_validator(mode="after")
    def validate_default_exits(self):
        target = self.default_take_profit
        if target and target.unit == "percent" and target.value > 100:
            raise ValueError("Take profit cannot exceed 100% of the entry premium")
        if (
            self.balance_protection_max_loss_unit == "percent"
            and self.balance_protection_max_loss_usd is not None
            and (self.balance_protection_max_loss_usd <= 0 or self.balance_protection_max_loss_usd > 100)
        ):
            raise ValueError("Balance Protection percentage must be between 0% and 100% of day capital")
        if (
            self.balance_protection_breakeven_unit == "percent"
            and self.balance_protection_breakeven_activation_usd is not None
            and self.balance_protection_breakeven_activation_usd > 100
        ):
            raise ValueError("Portfolio breakeven activation percentage cannot exceed 100% of TP")
        if (
            self.balance_protection_trail_activate_unit == "percent"
            and self.balance_protection_trail_activation_usd is not None
            and self.balance_protection_trail_activation_usd > 100
        ):
            raise ValueError("Portfolio trailing activation percentage cannot exceed 100% of TP")
        if (
            self.balance_protection_trail_offset_unit == "percent"
            and self.balance_protection_trail_offset_usd is not None
            and self.balance_protection_trail_offset_usd > 100
        ):
            raise ValueError("Portfolio trailing offset percentage from peak cannot exceed 100%")
        return self

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        return value.strip() if value is not None else None

    @field_validator("phone")
    @classmethod
    def clean_phone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class DeltaKeyRequest(BaseModel):
    api_key: SecretStr
    api_secret: SecretStr


class OperatorTokenRequest(BaseModel):
    token: SecretStr


class NvidiaNimRequest(BaseModel):
    api_key: SecretStr | None = None
    model: str | None = Field(default=None, min_length=2, max_length=160)

    @field_validator("model")
    @classmethod
    def clean_model(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class SmtpConfigRequest(BaseModel):
    smtp_enabled: bool = True
    smtp_host: str = Field(min_length=2, max_length=255)
    smtp_port: int = Field(default=587, ge=1, le=65535)
    smtp_user: str | None = Field(default=None, max_length=255)
    smtp_password: SecretStr | None = None
    smtp_from: str | None = Field(default=None, max_length=255)
    smtp_to: str | None = Field(default=None, max_length=255)
    smtp_use_tls: bool = True
    digest_email_enabled: bool = False
    digest_interval_minutes: int = Field(default=60, ge=5, le=10080)
    digest_time_ist: str = Field(default="09:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")

    @field_validator("smtp_host", "smtp_user", "smtp_from", "smtp_to")
    @classmethod
    def clean_smtp_str(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class PasswordChangeRequest(BaseModel):
    current_password: str | None = Field(default=None, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
