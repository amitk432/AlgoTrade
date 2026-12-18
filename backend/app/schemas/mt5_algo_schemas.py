from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.mt5_connection_schemas import FinitePrice, Symbol


class AlgoCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    connection_id: UUID
    name: str = Field(min_length=1, max_length=80)
    symbol: Symbol
    mode: Literal["paper", "live"] = "paper"
    fast: int = Field(default=10, ge=2, le=100)
    slow: int = Field(default=30, ge=3, le=300)
    direction: Literal["both", "long", "short"] = "both"
    lots: Decimal = Field(gt=0, le=100)
    stop_points: int = Field(gt=0, le=1000000)
    target_points: int = Field(gt=0, le=1000000)
    max_spread_points: Decimal = Field(ge=0, le=100000)
    max_slippage_points: int = Field(ge=0, le=10000)
    max_loss_usd: Decimal = Field(gt=0, le=100000)
    max_margin_usd: Decimal = Field(gt=0, le=1000000)
    paper_balance: Decimal = Field(gt=0, le=10000000)
    paper_leverage: Decimal = Field(ge=1, le=1000)
    paper_margin_rate: Decimal = Field(gt=0, le=100)
    commission_per_lot: Decimal = Field(ge=0, le=10000)

    @model_validator(mode="after")
    def check_periods(self):
        if self.fast >= self.slow:
            raise ValueError("Fast EMA must be shorter than slow EMA")
        return self


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmation: str = Field(default="", max_length=64)


class BrokerPosition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ticket: int = Field(gt=0, le=2**63 - 1)
    side: Literal["long", "short"]
    lots: FinitePrice
    entry: FinitePrice
    stop: FinitePrice
    target: FinitePrice


class Reconcile(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: Literal["flat", "owned", "conflict", "unavailable"]
    position: BrokerPosition | None = None

    @model_validator(mode="after")
    def position_matches(self):
        if (self.state == "owned") != (self.position is not None):
            raise ValueError("Invalid broker position state")
        return self


class IntentResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    receipt: str = Field(min_length=16, max_length=100)
    status: Literal["done", "rejected", "ambiguous"]
    reason: Literal[
        "filled",
        "quote_stale",
        "spread_limit",
        "position_conflict",
        "lot_invalid",
        "risk_limit",
        "margin_limit",
        "unsupported_mode",
        "stops_invalid",
        "broker_check_failed",
        "broker_rejected",
        "broker_uncertain",
        "execution_disabled",
        "expired",
    ]
    order: int | None = Field(default=None, ge=0, le=2**63 - 1)
    deal: int | None = Field(default=None, ge=0, le=2**63 - 1)
    retcode: int | None = Field(default=None, ge=0, le=2**31 - 1)
    price: FinitePrice | None = None
    volume: FinitePrice | None = None
