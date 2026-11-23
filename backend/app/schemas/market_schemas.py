from pydantic import BaseModel, ConfigDict


class MarketView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    symbol: str
    price: float
