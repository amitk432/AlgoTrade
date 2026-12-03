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
    initial_capital_usd: PremiumPoints = Decimal(100)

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
    breakeven_activation_unit: Literal["usd", "percent", "percent_sl"] = "usd"
    breakeven_buffer_usd: Decimal = Field(default=Decimal(1), ge=0, le=1_000_000)
    trailing_sl_enabled: bool = False
    trailing_activation_usd: Decimal = Field(default=Decimal(20), ge=0, le=1_000_000)
    trailing_activation_unit: Literal["usd", "percent", "percent_sl"] = "usd"
    trailing_offset_usd: Decimal = Field(default=Decimal(10), gt=0, le=1_000_000)
    trailing_offset_unit: Literal["usd", "percent", "percent_sl", "step_sl"] = "usd"
    trailing_interval_pct: Decimal = Field(default=Decimal(20), gt=0, le=100)

    @field_validator("entry_time", mode="before")
    @classmethod
    def parse_clock(cls, value):
        if isinstance(value, str) and value.strip().lower().endswith(("am", "pm")):
            return parse_entry_time(value)
        return value


class StraddleSummaryRequest(_StraddleExecutionFields, StraddleDateRange):
    pass


class StraddleDayTimelineRequest(_StraddleExecutionFields):
    date: date
    backtest_id: str | None = Field(default=None, max_length=120)
    entry_ist: str | None = Field(default=None, max_length=64)
    initial_capital_usd: PremiumPoints = Decimal(100)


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


class StraddleAutomationGrid(BaseModel):
    stop_losses: Annotated[list[PremiumPoints], Field(min_length=1)] | None = None
    take_profits: Annotated[list[PremiumPoints], Field(min_length=1)] | None = None
    stop_loss_unit: Literal["points", "percent"] = "points"
    take_profit_unit: Literal["points", "percent"] = "points"
    stop_losses_usd: Annotated[list[PremiumPoints], Field(min_length=1)] = Field(
        default_factory=lambda: [Decimal(30)]
    )
    take_profits_usd: Annotated[list[PremiumPoints], Field(min_length=1)] = Field(
        default_factory=lambda: [Decimal(30)]
    )
    weekday_groups: Annotated[list[WeekdayGroup], Field(min_length=1)] = Field(
        default_factory=lambda: [set(range(7))]
    )
    step: int = Field(default=5, ge=1, le=1440)
    exit_step: int = Field(default=5, ge=1, le=1440)
    entry_from: ClockText = "17:30"
    entry_to: ClockText = "17:30"
    exit_from: ClockText = "17:30"
    exit_to: ClockText = "17:30"
    entry_single_time: bool = False
    exit_single_time: bool = False
    periods_count: int = Field(default=1, ge=1, le=50)

    @property
    def stop_values(self):
        return self.stop_losses if self.stop_losses is not None else self.stop_losses_usd

    @property
    def take_values(self):
        return self.take_profits if self.take_profits is not None else self.take_profits_usd

    @property
    def stop_unit(self):
        return self.stop_loss_unit if self.stop_losses is not None else "usd"

    @property
    def take_unit(self):
        return self.take_profit_unit if self.take_profits is not None else "usd"

    @model_validator(mode="after")
    def validate_configurations(self):
        if self.stop_losses is not None:
            self.stop_losses = list(dict.fromkeys(self.stop_losses))
        if self.take_profits is not None:
            self.take_profits = list(dict.fromkeys(self.take_profits))
            if self.take_profit_unit == "percent" and max(self.take_profits) > 100:
                raise ValueError("Take profit cannot exceed 100% of the entry premium")
        self.stop_losses_usd = list(dict.fromkeys(self.stop_losses_usd))
        self.take_profits_usd = list(dict.fromkeys(self.take_profits_usd))
        self.weekday_groups = [
            set(group)
            for group in dict.fromkeys(
                tuple(sorted(group)) for group in self.weekday_groups
            )
        ]
        return self


class StraddleAutomationRequest(StraddleAutomationGrid):
    start_date: date
    end_date: date
    date_ranges: list[DatePeriod] | None = Field(default=None, max_length=50)
    lot_size: int = Field(default=100, ge=1, le=9_007_199_254_740_991)
    initial_capital_usd: PremiumPoints = Decimal(100)
    fee_bps: Decimal = Field(default=Decimal(0), ge=0, le=100, max_digits=8, decimal_places=4)
    slippage_points: Decimal = Field(default=Decimal(0), ge=0, le=10000, max_digits=10, decimal_places=4)

    @property
    def resolved_periods(self) -> list[DatePeriod]:
        if self.date_ranges:
            return self.date_ranges
        return [
            DatePeriod(
                label=f"{self.start_date.isoformat()} → {self.end_date.isoformat()}",
                start_date=self.start_date,
                end_date=self.end_date,
            )
        ]

    @model_validator(mode="after")
    def validate_dates(self):
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after start date.")
        if self.date_ranges:
            self.periods_count = len(self.date_ranges)
        return self


class OptionBuyingRequest(BaseModel):
    start_date: date
    end_date: date
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    after_time: str = Field(default="14:30", pattern=r"^\d{2}:\d{2}$")
    min_premium_usd: float = Field(default=2.0, ge=0.01, le=10000.0)
    max_premium_usd: float = Field(default=10.0, ge=0.01, le=10000.0)
    min_multiplier: float = Field(default=20.0, ge=1.0, le=10000.0)
    lot_size: int = Field(default=100, ge=1, le=1_000_000)
    option_type: Literal["both", "call", "put"] = "both"

    @model_validator(mode="after")
    def validate_option_buying(self):
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after start date.")
        if self.max_premium_usd < self.min_premium_usd:
            raise ValueError("Max premium must be greater than or equal to min premium.")
        if not self.weekdays:
            raise ValueError("Select at least one weekday.")
        if any(d < 0 or d > 6 for d in self.weekdays):
            raise ValueError("Weekdays must be between 0 (Mon) and 6 (Sun).")
        hh, mm = map(int, self.after_time.split(":"))
        if hh > 23 or mm > 59:
            raise ValueError("Invalid after_time; expected HH:MM (00:00-23:59).")
        return self
