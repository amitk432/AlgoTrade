from pydantic import BaseModel, ConfigDict


class OrderView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    symbol: str
    side: str
    quantity: float
    price: float


from typing import Literal

from pydantic import Field


class PaperOrder(BaseModel):
    symbol: str = Field(pattern=r"^[A-Z0-9_-]{2,40}$")
    quantity: float = Field(gt=0, allow_inf_nan=False)
    side: Literal["buy", "sell"]
