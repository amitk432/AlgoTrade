from datetime import date
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.strategies.btc_atm_straddle import (
    DEFAULT_MAX_EXIT_USD,
    StraddleHours,
    StraddleRules,
    parse_entry_time,
)

PremiumPoints = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=4)]


class BacktestView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    strategy_id: int
    symbol: str
    return_pct: float
    drawdown_pct: float


class StraddleDateRange(BaseModel):
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def validate_dates(self):
        if not 0 <= (self.end_date - self.start_date).days < 366:
            raise ValueError("Choose an inclusive date range of up to 366 days")
        return self


class StraddleBacktestRequest(StraddleRules, StraddleDateRange):
    pass


class StraddleSummaryRequest(StraddleHours, StraddleDateRange):
    lot_size: int = Field(default=100, gt=0, le=9_007_199_254_740_991)
    max_exit_usd: PremiumPoints | None = DEFAULT_MAX_EXIT_USD
    stop_loss_points: PremiumPoints = Decimal(500)
    take_profit_points: PremiumPoints = Decimal(500)

    @field_validator("entry_time", mode="before")
    @classmethod
    def parse_clock(cls, value):
        if isinstance(value, str) and value.strip().lower().endswith(("am", "pm")):
            return parse_entry_time(value)
        return value


ClockText = Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]


class StraddleSweepRequest(BaseModel):
    start_date: date
    end_date: date
    lot_size: int = Field(default=100, ge=1, le=9_007_199_254_740_991)
    max_exit_usd: PremiumPoints | None = DEFAULT_MAX_EXIT_USD
    stop_loss_points: PremiumPoints = Decimal(500)
    take_profit_points: PremiumPoints = Decimal(500)
    step: int = Field(default=1, ge=1, le=1440)
    entry_from: ClockText = "00:00"
    entry_to: ClockText = "23:59"
    exit_from: ClockText = "00:00"
    exit_to: ClockText = "23:59"

    @model_validator(mode="after")
    def validate_dates(self):
        if self.start_date > self.end_date:
            raise ValueError("End date must be on or after start date.")
        return self
