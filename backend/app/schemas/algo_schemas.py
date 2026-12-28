import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.services.option_moneyness import validate_moneyness

TIME_RE = re.compile(r"^\d{2}:\d{2}$")


class AlgoStrategyPayload(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    strategy_type: Literal["btc_atm_straddle", "xaut_atm_straddle"] = "btc_atm_straddle"
    execution_mode: Literal["paper", "live"] = "paper"
    symbol: Literal["BTC", "XAUT"] = "BTC"
    call_moneyness: str = "atm"
    put_moneyness: str = "atm"
    expiry_mode: Literal["daily", "next_day", "weekly"] = "daily"
    entry_time_ist: str = Field(default="21:30")
    exit_time_ist: str = Field(default="17:20")
    exit_next_day: bool = True
    active_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    lots_per_leg: int = Field(
        default_factory=lambda data: 1000 if data.get("symbol") == "XAUT" else 100,
        ge=1, le=100_000,
    )
    sizing_mode: Literal["fixed", "balanced", "auto_pct"] | None = None
    capital_allocation_pct: float | None = Field(default=75.0, ge=1.0, le=100.0)
    margin_buffer_pct: float = Field(default=5.0, ge=0.0, le=50.0)
    virtual_capital_usd: float | None = Field(default=1000.0, gt=0.0, le=10_000_000.0)
    capital_ceiling_usd: float | None = Field(default=None, gt=0.0, le=10_000_000.0)
    max_total_lots: int | None = Field(default=None, ge=2, le=1_000_000)
    max_sl_risk_pct: float | None = Field(default=None, gt=0.0, le=100.0)
    clamp_to_bid_depth: bool = False
    normalize_lots_enabled: bool = False
    total_lots: int | None = Field(default=None, ge=2, le=1_000_000)
    normalize_price_source: Literal["mark", "bid"] = "mark"
    leverage: int = Field(default=100, ge=1, le=200)
    max_leverage_cap: int | None = Field(default=None, ge=1, le=200)
    sideways_filter_enabled: bool = False
    max_spot_move_pct: float = Field(default=1.2, gt=0.05, le=25.0)
    prem_diff_filter_enabled: bool = False
    max_prem_diff_pct: float = Field(default=10.0, ge=0.5, le=100.0)
    prem_diff_scan_before_minutes: int = Field(default=30, ge=0, le=180)
    prem_diff_enter_on_timeout: bool = False
    prem_diff_price_source: Literal["mark", "bid"] = "mark"
    combined_prem_filter_enabled: bool = False
    min_combined_premium_usd: float = Field(default=0.0, ge=0.0, le=50_000.0)
    max_combined_premium_usd: float | None = Field(default=None, gt=0.0, le=50_000.0)
    combined_stop_loss_usd: float = Field(default=50.0, gt=0.0, le=1_000_000.0)
    combined_sl_unit: Literal["percent", "points", "usd"] = "percent"
    combined_take_profit_usd: float = Field(default=50.0, gt=0.0, le=1_000_000.0)
    combined_tp_unit: Literal["percent", "points", "usd"] = "percent"
    trailing_sl_enabled: bool = False
    trailing_sl_activate_usd: float = Field(default=20.0, ge=0.0, le=1_000_000.0)
    trailing_activate_unit: Literal["usd", "percent"] = "usd"
    trailing_sl_offset_usd: float = Field(default=10.0, gt=0.0, le=1_000_000.0)
    trailing_offset_unit: Literal["usd", "percent"] = "usd"
    disable_tp_on_trailing: bool = False
    breakeven_enabled: bool = False
    move_sl_to_breakeven_usd: float = Field(default=10.0, ge=0.0, le=1_000_000.0)
    breakeven_unit: Literal["usd", "percent"] = "usd"
    breakeven_buffer_usd: float = Field(default=1.0, ge=0.0, le=1_000_000.0)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        return v.strip()

    @field_validator("call_moneyness", "put_moneyness", mode="before")
    @classmethod
    def check_moneyness(cls, v: object) -> str:
        return validate_moneyness(v)

    @field_validator("entry_time_ist", "exit_time_ist")
    @classmethod
    def check_hhmm(cls, v: str) -> str:
        val = v.strip()
        if not TIME_RE.match(val):
            raise ValueError("Time must be HH:MM (24-hour IST)")
        hh, mm = map(int, val.split(":"))
        if hh > 23 or mm > 59:
            raise ValueError("Invalid hour or minute in HH:MM")
        return val

    @field_validator("active_days")
    @classmethod
    def check_days(cls, v: list[int]) -> list[int]:
        days = sorted({d for d in v if 0 <= d <= 6})
        if not days:
            raise ValueError("Select at least one weekday")
        return days

    @model_validator(mode="after")
    def validate_units(self):
        if self.combined_tp_unit == "percent" and self.combined_take_profit_usd > 100:
            raise ValueError("Take profit percentage cannot exceed 100% of entry premium.")
        if self.breakeven_unit == "percent" and self.move_sl_to_breakeven_usd > 100:
            raise ValueError("Breakeven activation percentage cannot exceed 100% of TP.")
        if self.trailing_activate_unit == "percent" and self.trailing_sl_activate_usd > 100:
            raise ValueError("Trailing activation percentage cannot exceed 100% of TP.")
        if self.trailing_offset_unit == "percent" and self.trailing_sl_offset_usd > 100:
            raise ValueError("Trailing offset percentage from peak must be between 0% and 100%.")
        if (
            self.combined_prem_filter_enabled
            and self.max_combined_premium_usd is not None
            and self.min_combined_premium_usd > 0
            and self.max_combined_premium_usd <= self.min_combined_premium_usd
        ):
            raise ValueError("Max combined premium must be greater than min combined premium.")
        if self.sizing_mode is None:
            self.sizing_mode = "balanced" if self.normalize_lots_enabled else "fixed"
        elif self.sizing_mode == "fixed":
            self.normalize_lots_enabled = False
        elif self.sizing_mode == "balanced":
            self.normalize_lots_enabled = True
        self.exit_next_day = self.exit_time_ist <= self.entry_time_ist
        self.strategy_type = "xaut_atm_straddle" if self.symbol == "XAUT" else "btc_atm_straddle"
        return self
