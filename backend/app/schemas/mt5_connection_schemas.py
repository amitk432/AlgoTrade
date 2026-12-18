from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StringConstraints,
    model_validator,
)

Symbol = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=1,
        max_length=32,
        pattern=r"^[A-Za-z0-9._+\-# /!]+$",
    ),
]
Timeframe = Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
FinitePrice = Annotated[float, Field(gt=0, le=1e12, allow_inf_nan=False)]
Volume = Annotated[int, Field(ge=0, le=2**63 - 1)]


class ConnectionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    broker: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]
    server: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)
    ]
    username: SecretStr
    password: SecretStr
    symbols: list[Symbol] = Field(min_length=1, max_length=5)
    timeframe: Timeframe = "M15"
    history_days: int = Field(default=7, ge=1, le=90)

    @model_validator(mode="after")
    def unique_symbols(self):
        if len(set(self.symbols)) != len(self.symbols):
            raise ValueError("Select distinct exact symbols")
        return self


class Quote(BaseModel):
    model_config = ConfigDict(extra="forbid")
    time_msc: int = Field(gt=0)
    bid: FinitePrice
    ask: FinitePrice

    @model_validator(mode="after")
    def check_spread(self):
        if self.ask < self.bid:
            raise ValueError("Invalid bid/ask")
        return self


class ContractSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: Symbol
    calc_mode: str = Field(max_length=32)
    chart_mode: int
    profit_currency: str = Field(max_length=16)
    margin_currency: str = Field(max_length=16)
    currency_base: str | None = Field(default=None, max_length=16)
    point: FinitePrice
    tick_size: FinitePrice
    contract_size: FinitePrice
    volume_min: FinitePrice
    volume_max: FinitePrice
    volume_step: FinitePrice
    volume_limit: Annotated[float, Field(ge=0, allow_inf_nan=False)] | None = None
    digits: int = Field(ge=0, le=16)
    captured_at: str = Field(max_length=48)


class MarketBar(BaseModel):
    model_config = ConfigDict(extra="forbid")
    time: int = Field(ge=0)
    open: FinitePrice
    high: FinitePrice
    low: FinitePrice
    close: FinitePrice
    tick_volume: Volume
    spread: Volume
    real_volume: Volume

    @model_validator(mode="after")
    def valid_ohlc(self):
        if self.low > min(self.open, self.close) or self.high < max(
            self.open, self.close
        ):
            raise ValueError("Invalid OHLC envelope")
        return self


class MarketReport(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: Symbol
    timeframe: Timeframe
    spec: ContractSpec
    quote: Quote | None = None
    start: int | None = Field(default=None, ge=0)
    end: int | None = Field(default=None, ge=0)
    bars: list[MarketBar] = Field(default_factory=list, max_length=2000)
    history_error: bool = False


class AgentError(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: Literal[
        "terminal_unavailable",
        "identity_mismatch",
        "symbol_unavailable",
        "connector_error",
        "history_unavailable",
    ]
