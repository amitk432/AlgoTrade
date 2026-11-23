from pydantic import BaseModel, ConfigDict


class TradeView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    order_id: int
    symbol: str
    quantity: float
    price: float
    side: str
