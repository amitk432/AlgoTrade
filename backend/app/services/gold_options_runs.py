import json
import logging
from datetime import date
from tempfile import TemporaryFile
from typing import Literal

from pydantic import BaseModel, Field, model_validator
from sqlalchemy.exc import SQLAlchemyError

from app.backtesting.gold_options_straddle import (
    GoldOptionsStraddleConfig,
    run_gold_options_straddle_backtest,
)
from app.core.config import settings
from app.core.exceptions import InsufficientHistory
from app.repositories import backtest_repository
from app.services.backtest_timelines import TimelineWriter

logger = logging.getLogger(__name__)


class GoldOptionsStraddleRequest(BaseModel):
    start_date: date
    end_date: date
    entry_time_ist: str = Field(default="22:00", pattern=r"^\d{2}:\d{2}$")
    exit_time_ist: str | None = Field(default="09:00", pattern=r"^\d{2}:\d{2}$")
    exit_next_day: bool = True
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    lots_per_leg: int = Field(default=1000, ge=1, le=100_000)
    initial_capital_usd: float = Field(default=1000.0, gt=0, le=10_000_000)
    sideways_filter_enabled: bool = False
    max_spot_move_pct: float = Field(default=1.2, gt=0.05, le=25.0)
    sl_value: float = Field(default=50.0, gt=0.0, le=1_000_000.0)
    sl_unit: Literal["percent", "points", "usd"] = "percent"
    tp_value: float = Field(default=50.0, gt=0.0, le=1_000_000.0)
    tp_unit: Literal["percent", "points", "usd"] = "percent"
    breakeven_enabled: bool = True
    breakeven_activation_usd: float = Field(default=20.0, ge=0.0, le=1_000_000.0)
    breakeven_activation_unit: Literal["usd", "percent"] = "percent"
    breakeven_buffer_usd: float = Field(default=1.0, ge=0.0, le=1_000_000.0)
    trailing_sl_enabled: bool = True
    trailing_activation_usd: float = Field(default=20.0, ge=0.0, le=1_000_000.0)
    trailing_activation_unit: Literal["usd", "percent"] = "percent"
    trailing_offset_usd: float = Field(default=50.0, gt=0.0, le=1_000_000.0)
    trailing_offset_unit: Literal["usd", "percent"] = "percent"
    disable_tp_on_trailing: bool = False
    fee_bps: float = Field(default=0.0, ge=0.0, le=100.0)
    slippage_points: float = Field(default=0.0, ge=0.0, le=500.0)

    @model_validator(mode="after")
    def validate_rules(self):
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after start date.")
        if (self.end_date - self.start_date).days > 5500:
            raise ValueError("Select at most 5,501 days per replay.")
        if self.tp_unit == "percent" and self.tp_value > 100:
            raise ValueError("Take profit cannot exceed 100% of entry premium.")
        if self.breakeven_activation_unit == "percent" and self.breakeven_activation_usd > 100:
            raise ValueError("Breakeven activation percentage cannot exceed 100% of TP.")
        if self.trailing_activation_unit == "percent" and self.trailing_activation_usd > 100:
            raise ValueError("Trailing activation percentage cannot exceed 100% of TP.")
        if self.trailing_offset_unit == "percent" and self.trailing_offset_usd > 100:
            raise ValueError("Trailing offset percentage from peak must be between 0% and 100%.")
        return self


async def _save_options_run(db, account, body: "GoldOptionsStraddleRequest", result: dict, writer: TimelineWriter | None = None) -> str | None:
    """Persist the run under Saved runs (symbol XAUT) like BTC manual backtests; a save failure never loses the result."""
    params = body.model_dump(mode="json")
    params_hash = backtest_repository.compute_params_hash("manual", {"symbol": "XAUT", **params})
    start_s = backtest_repository._short_date(body.start_date)
    end_s = backtest_repository._short_date(body.end_date)
    entry = body.entry_time_ist.replace(":", "")
    try:
        async with db.begin_nested():
            code = await backtest_repository.ensure_unique_code(
                db, f"XAU-{start_s}-{end_s}-{entry}-L{body.lots_per_leg}-{params_hash[:4].upper()}"
            )
            capital = float(body.initial_capital_usd) or 1.0
            row = await backtest_repository.save(
                db,
                backtest_code=code,
                mode="manual",
                params_hash=params_hash,
                user_id=account.id if account is not None else None,
                strategy_id=1,
                symbol="XAUT",
                title=f"{start_s}–{end_s} · {body.entry_time_ist}→{body.exit_time_ist or '21:30'} · {body.lots_per_leg} lots",
                params_json=json.dumps(params, sort_keys=True, default=str),
                result_json=json.dumps({**result, "backtest_id": code}, default=str),
                return_pct=float(result.get("capital_return_pct") or 0),
                drawdown_pct=round(abs(float(result.get("max_drawdown_usd") or 0)) / capital * 100, 4),
                net_pnl_usd=float(result.get("net_pnl_usd") or 0),
                trades_count=len(result.get("trades") or []),
            )
            if writer and row is not None:
                await writer.save(db, row.id)
        return code if row is not None else None
    except SQLAlchemyError as exc:
        logger.warning("Could not save gold options backtest: %s", exc)
        return None


async def run_options(db, account, body: GoldOptionsStraddleRequest, *, progress=None):
    cfg = GoldOptionsStraddleConfig(
        start_date=body.start_date,
        end_date=body.end_date,
        entry_time_ist=body.entry_time_ist,
        exit_time_ist=body.exit_time_ist,
        exit_next_day=body.exit_next_day,
        weekdays=tuple(sorted({d for d in body.weekdays if 0 <= d <= 6}) or range(7)),
        lots_per_leg=body.lots_per_leg,
        initial_capital_usd=body.initial_capital_usd,
        sideways_filter_enabled=body.sideways_filter_enabled,
        max_spot_move_pct=body.max_spot_move_pct,
        sl_value=body.sl_value,
        sl_unit=body.sl_unit,
        tp_value=body.tp_value,
        tp_unit=body.tp_unit,
        breakeven_enabled=body.breakeven_enabled,
        breakeven_activation_usd=body.breakeven_activation_usd,
        breakeven_activation_unit=body.breakeven_activation_unit,
        breakeven_buffer_usd=body.breakeven_buffer_usd,
        trailing_sl_enabled=body.trailing_sl_enabled,
        trailing_activation_usd=body.trailing_activation_usd,
        trailing_activation_unit=body.trailing_activation_unit,
        trailing_offset_usd=body.trailing_offset_usd,
        trailing_offset_unit=body.trailing_offset_unit,
        disable_tp_on_trailing=body.disable_tp_on_trailing,
        fee_bps=body.fee_bps,
        slippage_points=body.slippage_points,
    )
    separate = settings.low_memory_mode or (body.end_date - body.start_date).days >= 30
    with TemporaryFile() as spool:
        writer = TimelineWriter(spool) if separate else None
        result = await run_gold_options_straddle_backtest(cfg, progress=progress, timeline_sink=writer.append if writer else None)
        if writer:
            result["timeline_storage"] = "daily"
        code = await _save_options_run(db, account, body, result, writer)
        if writer and not code:
            raise InsufficientHistory("Could not store the daily replay. Please retry or use a shorter range.")
        return {**result, "backtest_id": code} if code else result
