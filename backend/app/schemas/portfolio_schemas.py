from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class PlaceOrderRequest(BaseModel):
    product_id: int = Field(gt=0)
    side: Literal["buy", "sell"]
    size: int = Field(gt=0, le=1_000_000)
    order_type: Literal["market_order", "limit_order"] = "limit_order"
    limit_price: Decimal | None = Field(default=None, gt=0)
    reduce_only: bool = False
    leverage: int | None = Field(default=None, ge=1, le=200)

    @model_validator(mode="after")
    def validate_limit_price(self):
        if self.order_type == "limit_order" and self.limit_price is None:
            raise ValueError("limit_price is required for limit orders.")
        return self


class EditOrderRequest(BaseModel):
    product_id: int = Field(gt=0)
    limit_price: Decimal | None = Field(default=None, gt=0)
    size: int | None = Field(default=None, gt=0, le=1_000_000)


class ClosePositionRequest(BaseModel):
    product_id: int = Field(gt=0)
    current_size: int
    close_size: int | None = Field(default=None, gt=0)
    order_type: Literal["market_order", "limit_order"] = "market_order"
    limit_price: Decimal | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def validate_close(self):
        if self.current_size == 0:
            raise ValueError("Position size is already zero.")
        if self.order_type == "limit_order" and self.limit_price is None:
            raise ValueError("limit_price is required for limit close orders.")
        return self


class PositionCloseSnapshot(BaseModel):
    product_id: int = Field(gt=0)
    size: int


class CloseAllPositionsRequest(BaseModel):
    positions: list[PositionCloseSnapshot] = Field(min_length=1)


class LotBalancePreviewRequest(BaseModel):
    mode: Literal["total_split", "ce_to_pe", "pe_to_ce"] = "total_split"
    total_lots: int | None = Field(default=None, ge=2, le=1_000_000)
    base_lots: int | None = Field(default=None, ge=1, le=1_000_000)
    call_product_id: int | None = Field(default=None, gt=0)
    put_product_id: int | None = Field(default=None, gt=0)
    ce_premium: float | None = Field(default=None, gt=0)
    pe_premium: float | None = Field(default=None, gt=0)
    price_source: Literal["mark", "bid"] = "mark"
    symbol: Literal["BTC", "XAUT"] = "BTC"


class LiveStraddleOrderRequest(BaseModel):
    call_product_id: int = Field(gt=0)
    put_product_id: int = Field(gt=0)
    side: Literal["sell", "buy"] = "sell"
    size: int | None = Field(default=None, gt=0, le=1_000_000)
    normalize_lots: bool = False
    total_lots: int | None = Field(default=None, ge=2, le=1_000_000)
    normalize_price_source: Literal["mark", "bid"] = "mark"
    order_type: Literal["market_order", "limit_order"] = "limit_order"
    call_limit_price: Decimal | None = Field(default=None, gt=0)
    put_limit_price: Decimal | None = Field(default=None, gt=0)
    reduce_only: bool = False
    leverage: int | None = Field(default=None, ge=1, le=200)
    max_leverage: bool = False  # highest Delta allows per contract, like algo entries

    @model_validator(mode="after")
    def validate_straddle(self):
        if self.normalize_lots:
            if self.total_lots is None and self.size is None:
                raise ValueError("Provide total_lots (or size) when lot balancing is enabled.")
        elif self.size is None:
            raise ValueError("Provide size when lot balancing is disabled.")
        if self.order_type == "limit_order" and (
            self.call_limit_price is None or self.put_limit_price is None
        ):
            raise ValueError("Provide both call_limit_price and put_limit_price for limit straddle orders.")
        return self
