from pydantic import BaseModel, ConfigDict


class PositionView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    symbol: str
    quantity: float
