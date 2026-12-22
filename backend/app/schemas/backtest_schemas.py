from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.strategies.btc_atm_straddle import (
    DEFAULT_MAX_EXIT_USD,
    PremiumThreshold,
    StraddleHours,
    StraddleRules,
    exit_limit_points,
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
    weekdays: set[Annotated[int, Field(strict=True, ge=0, le=6)]] = Field(
        default_factory=lambda: set(range(7)), min_length=1
    )
    initial_capital_usd: PremiumPoints = Decimal(1000)

    @model_validator(mode="after")
    def validate_dates(self):
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after the start date")
        return self


class StraddleBacktestRequest(StraddleRules, StraddleDateRange):
    pass


class StraddleEntryPreviewRequest(StraddleHours, StraddleDateRange):
    pass


class CombinedExitThreshold(BaseModel):
    unit: Literal["points", "percent", "usd"]
    value: PremiumPoints

    def to_premium_threshold(self, lot_size):
        if self.unit == "usd":
            # Converting the position's USD change can produce fractional points.
            return PremiumThreshold(unit="points", value=self.value).model_copy(
                update={"value": exit_limit_points(lot_size, self.value)}
            )
        return PremiumThreshold(unit=self.unit, value=self.value)


class DatePeriod(BaseModel):
    label: str | None = Field(default=None, max_length=64)
    start_date: date
    end_date: date

    @model_validator(mode="after")
    def validate_dates(self):
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after start date.")
        return self


class CombinedExitSettings(BaseModel):
    lot_size: int = Field(default=100, gt=0, le=9_007_199_254_740_991)
    max_exit_usd: PremiumPoints | None = DEFAULT_MAX_EXIT_USD
    stop_loss_points: PremiumPoints = Decimal(500)
    take_profit_points: PremiumPoints = Decimal(500)
    stop_loss: CombinedExitThreshold | None = None
    take_profit: CombinedExitThreshold | None = None

    @model_validator(mode="after")
    def validate_combined_exits(self):
        if (self.stop_loss is None) != (self.take_profit is None):
            raise ValueError("Enter both combined exits")
        target = self.take_profit
        if target and target.unit == "percent" and target.value > 100:
            raise ValueError("Take profit cannot exceed 100% of the entry premium")
        return self


class _StraddleExecutionFields(StraddleHours, CombinedExitSettings):
    rebalance_on_imbalance: bool = False
    fee_bps: Decimal = Field(default=Decimal(0), ge=0, le=100, max_digits=8, decimal_places=4)
    slippage_points: Decimal = Field(default=Decimal(0), ge=0, le=10000, max_digits=10, decimal_places=4)
    breakeven_enabled: bool = False
    breakeven_activation_usd: Decimal = Field(default=Decimal(10), ge=0, le=1_000_000)
    breakeven_activation_unit: Literal["usd", "percent"] = "usd"
    breakeven_buffer_usd: Decimal = Field(default=Decimal(1), ge=0, le=1_000_000)
    trailing_sl_enabled: bool = False
    trailing_activation_usd: Decimal = Field(default=Decimal(20), ge=0, le=1_000_000)
    trailing_activation_unit: Literal["usd", "percent"] = "usd"
    trailing_offset_usd: Decimal = Field(default=Decimal(10), gt=0, le=1_000_000)
    trailing_offset_unit: Literal["usd", "percent"] = "usd"
    disable_tp_on_trailing: bool = False
    prem_diff_filter_enabled: bool = False
    max_prem_diff_pct: Decimal = Field(default=Decimal(10), ge=Decimal("0.5"), le=Decimal(100))
    prem_diff_scan_before_minutes: int = Field(default=30, ge=0, le=180)
    prem_diff_enter_on_timeout: bool = False

    @field_validator("entry_time", mode="before")
    @classmethod
    def parse_clock(cls, value):
        if isinstance(value, str) and value.strip().lower().endswith(("am", "pm")):
            return parse_entry_time(value)
        return value

    @model_validator(mode="after")
    def validate_execution_percentages(self):
        if self.breakeven_activation_unit == "percent" and self.breakeven_activation_usd > 100:
            raise ValueError("Breakeven activation percentage cannot exceed 100% of TP.")
        if self.trailing_activation_unit == "percent" and self.trailing_activation_usd > 100:
            raise ValueError("Trailing activation percentage cannot exceed 100% of TP.")
        if self.trailing_offset_unit == "percent" and self.trailing_offset_usd > 100:
            raise ValueError("Trailing offset percentage from peak must be between 0% and 100%.")
        return self


class StraddleSummaryRequest(_StraddleExecutionFields, StraddleDateRange):
    pass


class StraddleDayTimelineRequest(_StraddleExecutionFields):
    date: date
    backtest_id: str | None = Field(default=None, max_length=120)
    entry_ist: str | None = Field(default=None, max_length=64)
    initial_capital_usd: PremiumPoints = Decimal(1000)


ClockText = Annotated[str, Field(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]
WeekdayGroup = Annotated[
    set[Annotated[int, Field(strict=True, ge=0, le=6)]], Field(min_length=1)
]


class StraddleSweepRequest(CombinedExitSettings):
    start_date: date
    end_date: date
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
