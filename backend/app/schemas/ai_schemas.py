from typing import Any, Literal

from pydantic import BaseModel, Field

AiModule = Literal[
    "terminal",
    "risk",
    "mt5_algo",
    "mt5_replay",
    "gold_futures",
    "delta_neutral",
    "settings",
    "health",
    "manual_backtest",
    "algo_trade",
    "portfolio_overview",
    "portfolio_active",
    "portfolio_history",
]


class AiAdviseRequest(BaseModel):
    module: AiModule
    context: dict[str, Any] = Field(default_factory=dict)
    question: str | None = Field(default=None, max_length=1000)
    model: str | None = Field(default=None, min_length=2, max_length=160)
