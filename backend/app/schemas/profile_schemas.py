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
    default_stop_loss_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    default_take_profit_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)

    default_stop_loss: PremiumThreshold | None = None
    default_take_profit: PremiumThreshold | None = None
    balance_protection_enabled: bool | None = None
    balance_protection_max_loss_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    balance_protection_breakeven_enabled: bool | None = None
    balance_protection_breakeven_activation_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    balance_protection_breakeven_profit_usd: Decimal | None = Field(default=None, ge=0, le=10_000_000)
    balance_protection_trailing_enabled: bool | None = None
    balance_protection_trail_activation_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)
    balance_protection_trail_offset_usd: Decimal | None = Field(default=None, gt=0, le=10_000_000)

    @model_validator(mode="after")
    def validate_default_exits(self):
        target = self.default_take_profit
        if target and target.unit == "percent" and target.value > 100:
            raise ValueError("Take profit cannot exceed 100% of the entry premium")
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


class PasswordChangeRequest(BaseModel):
    current_password: str | None = Field(default=None, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
