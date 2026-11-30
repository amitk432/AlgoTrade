from typing import Any, Literal

from pydantic import BaseModel, Field

AiModule = Literal[
    "manual_backtest",
    "automation",
    "algo_trade",
    "portfolio_overview",
    "portfolio_active",
    "portfolio_history",
    "portfolio_chain",
]


class AiAdviseRequest(BaseModel):
    module: AiModule
    context: dict[str, Any] = Field(default_factory=dict)
    question: str | None = Field(default=None, max_length=1000)
    model: str | None = Field(default=None, min_length=2, max_length=160)
