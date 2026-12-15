"""Gold (XAUT) workspace API: instrument, market quote, data coverage, Gold backtesting and paper algos.

Read-mostly + owner-scoped Gold backtests & paper trading drafts (file-backed under gold-data/).
There is no route that can place, edit, or cancel a live Gold exchange order.
"""

import hashlib
import json
import logging
import re
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy.exc import SQLAlchemyError

from app.backtesting.gold_options_straddle import (
    GoldOptionsStraddleConfig,
    get_gold_options_straddle_dates,
    run_gold_options_straddle_backtest,
)
from app.core.config import settings
from app.core.security import Account
from app.db.dependencies import Database
from app.gold import data
from app.gold.bars import aggregate
from app.gold.engine import run_backtest
from app.gold.instruments import GOLD_SYMBOLS, load_spec
from app.gold.metrics import regime_breakdown, summarize
from app.gold.strategy import (
    TEMPLATES,
    Costs,
    Level,
    Session,
    Sizing,
    StrategySpec,
    Trailing,
)
from app.repositories import backtest_repository
from app.routes.algo_route import get_options_preview
from app.services.portfolio_services import owner_key_for

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/gold")


def _owner(account) -> str:
    return owner_key_for(account).replace(":", "-")


def _enabled() -> None:
    if not settings.gold_enabled:
        raise HTTPException(404, "Gold workspace is disabled (GOLD_ENABLED=false)")


def _bt_dir(owner: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", owner):
        raise ValueError("invalid owner key")
    return settings.gold_data_dir / "backtests" / owner


def _write_json(path: Path, obj: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(json.dumps(obj, indent=1, default=str))
    tmp.replace(path)


@router.get("/templates")
def templates():
    _enabled()
    return [
        {
            "name": t.name,
            "title": t.title,
            "description": t.description,
            "params": {k: {"min": a, "max": b, "default": d} for k, (a, b, d) in t.params.items()},
        }
        for t in TEMPLATES.values()
        if t.name != "rules"
    ]


@router.get("/backtest/dates")
def backtest_dates(symbol: str = "XAUTUSD"):
    _enabled()
    if symbol not in GOLD_SYMBOLS:
        raise HTTPException(400, "unknown gold symbol")
    snap = data.latest_snapshot(symbol)
    inst = load_spec(symbol)
    start_date: str | None = None
    end_date: str | None = None
    verified_days = 0
    total_days = 0
    if snap is not None:
        audit_path = data.root() / "reports" / f"audit_{snap['id']}.json"
        if audit_path.exists():
            audit = json.loads(audit_path.read_text())
            days = sorted((audit.get("days") or {}).keys())
            if days:
                start_date, end_date = days[0], days[-1]
                total_days = len(days)
            verified_days = int((audit.get("summary") or {}).get("verified_days") or 0)
        if not start_date or not end_date:
            series = data.read_series(snap, "trade")
            if series:
                start_date = datetime.fromtimestamp(int(series[0][0]), UTC).strftime("%Y-%m-%d")
                end_date = datetime.fromtimestamp(int(series[-1][0]), UTC).strftime("%Y-%m-%d")
    return {
        "symbol": symbol,
        "snapshot_id": snap["id"] if snap else None,
        "start_date": start_date,
        "end_date": end_date,
        "verified_days": verified_days,
        "total_days": total_days,
        "timeframes": [1, 5, 15, 30, 60, 240, 1440],
        "instrument": inst.to_json() if inst else None,
        "templates": templates(),
    }


class GoldBacktestRequest(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    symbol: str = "XAUTUSD"
    template: str = "ema_cross"
    params: dict[str, float] = Field(default_factory=dict)
    direction: Literal["both", "long", "short"] = "both"
    signal_tf_min: int = Field(default=15, ge=1, le=1440)
    confirm_tf_min: int | None = Field(default=None, ge=1, le=10080)
    confirm_ema: int = Field(default=50, ge=2, le=400)
    start_date: date
    end_date: date
    capital_usd: float = Field(default=1000.0, gt=0, le=10_000_000)
    leverage: float = Field(default=5.0, gt=0, le=20)
    sizing_mode: Literal["fixed_contracts", "risk_pct", "notional_pct"] = "risk_pct"
    sizing_value: float = Field(default=1.0, gt=0)
    stop_kind: Literal["none", "percent", "points", "atr"] = "atr"
    stop_value: float = Field(default=2.0, ge=0)
    target_kind: Literal["none", "percent", "points", "atr"] = "atr"
    target_value: float = Field(default=4.0, ge=0)
    trailing_kind: Literal["none", "percent", "points", "atr"] = "none"
    trailing_value: float = Field(default=0.0, ge=0)
    trailing_activate_r: float = Field(default=0.0, ge=0)
    breakeven_r: float | None = Field(default=None, gt=0)
    max_hold_bars: int | None = Field(default=None, ge=1, le=10_000)
    session_preset: Literal["all", "asia", "london", "new_york", "london_ny_overlap"] = "all"
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    half_spread_ticks: float = Field(default=1.0, ge=0, le=1000)
    slippage_ticks: float = Field(default=1.0, ge=0, le=1000)
    fee_multiplier: float = Field(default=1.0, ge=0, le=10)
    funding: Literal["estimated", "none"] = "estimated"
    save_run: bool = True


@router.post("/backtest")
def run_gold_backtest_endpoint(account: Account, body: GoldBacktestRequest):
    _enabled()
    if body.symbol not in GOLD_SYMBOLS:
        raise HTTPException(400, "unknown gold symbol")
    if body.end_date < body.start_date:
        raise HTTPException(422, "End date must be on or after start date.")
    try:
        spec = StrategySpec(
            name=body.title or f"Gold {body.template} ({body.signal_tf_min}m)",
            template=body.template,
            params=body.params,
            symbol=body.symbol,
            direction=body.direction,
            signal_tf_min=body.signal_tf_min,
            confirm_tf_min=body.confirm_tf_min,
            confirm_ema=body.confirm_ema,
            stop=Level(kind=body.stop_kind, value=0.0 if body.stop_kind == "none" else body.stop_value),
            target=Level(kind=body.target_kind, value=0.0 if body.target_kind == "none" else body.target_value),
            trailing=Trailing(
                kind=body.trailing_kind,
                value=0.0 if body.trailing_kind == "none" else body.trailing_value,
                activate_r=body.trailing_activate_r,
            ),
            breakeven_r=body.breakeven_r,
            max_hold_bars=body.max_hold_bars,
            sizing=Sizing(mode=body.sizing_mode, value=body.sizing_value),
            leverage=body.leverage,
            capital_usd=body.capital_usd,
            costs=Costs(
                half_spread_ticks=body.half_spread_ticks,
                slippage_ticks=body.slippage_ticks,
                fee_multiplier=body.fee_multiplier,
                funding=body.funding,
            ),
            session=Session(preset=body.session_preset, weekdays=body.weekdays or [0, 1, 2, 3, 4, 5, 6]),
        )
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc

    inst = load_spec(body.symbol)
    if inst is None:
        raise HTTPException(404, "XAUTUSD contract specification not synced yet.")
    snap_meta = data.latest_snapshot(body.symbol)
    if snap_meta is None:
        raise HTTPException(404, "No XAUTUSD historical snapshot stored yet.")
    snap = data.load_snapshot(snap_meta["id"])

    start_s = int(datetime.combine(body.start_date, time.min, UTC).timestamp())
    end_s = int(datetime.combine(body.end_date + timedelta(days=1), time.min, UTC).timestamp())
    warmup_start_s = start_s - 10 * 86400

    trade_rows = data.read_series(snap, "trade", warmup_start_s, end_s)
    if not any(start_s <= row[0] < end_s for row in trade_rows):
        raise HTTPException(422, f"No 1-minute candle bars available between {body.start_date} and {body.end_date}.")
    mark_rows = data.read_series(snap, "mark", start_s, end_s)
    mark_map = {int(r[0]): r[1:5] for r in mark_rows}
    funding_rows = data.read_series(snap, "funding", warmup_start_s, end_s)

    res = run_backtest(spec, inst, trade_rows, mark_map, funding_rows, start_s, end_s)
    summary = summarize(res)
    now_iso = datetime.now(UTC).isoformat()
    run_id = "GOLD-" + hashlib.sha256(f"{_owner(account)}|{spec.hash}|{body.start_date}|{body.end_date}|{now_iso}".encode()).hexdigest()[:10].upper()

    payload = {
        "backtest_id": run_id,
        "title": body.title or f"{spec.template} · {spec.signal_tf_min}m · {body.start_date}→{body.end_date}",
        "created_at": now_iso,
        "symbol": body.symbol,
        "snapshot_id": snap["id"],
        "start_date": body.start_date.isoformat(),
        "end_date": body.end_date.isoformat(),
        "spec": spec.model_dump(mode="json"),
        "spec_hash": spec.hash,
        "instrument": inst.to_json(),
        "summary": summary,
        "regimes": regime_breakdown(res.trades, aggregate(data.read_series(snap, "trade", start_s - 60 * 86400, end_s), 1440)),
        "equity_curve": [{"time": int(t), "equity_usd": round(float(eq), 2)} for t, eq in res.equity_curve],
        "daily_equity": [{"date": d, "equity_usd": round(float(eq), 2)} for d, eq in res.daily_equity],
        "trades": [t.to_json() for t in res.trades],
    }
    if body.save_run:
        _write_json(_bt_dir(_owner(account)) / f"{run_id}.json", payload)
    return payload


def _shared_run_path(backtest_id: str) -> Path | None:
    """Saved runs are shared across users: find the file in whichever owner folder holds it."""
    return next((settings.gold_data_dir / "backtests").glob(f"*/{backtest_id}.json"), None)


@router.get("/backtests")
def list_gold_backtests(account: Account):
    _enabled()
    root = settings.gold_data_dir / "backtests"
    if not root.is_dir():
        return []
    mine = _owner(account)
    out = []
    for p in root.glob("*/*.json"):
        run = json.loads(p.read_text())
        out.append({
            "backtest_id": run["backtest_id"],
            "title": run["title"],
            "created_at": run["created_at"],
            "symbol": run.get("symbol", "XAUTUSD"),
            "start_date": run["start_date"],
            "end_date": run["end_date"],
            "spec": run["spec"],
            "spec_hash": run["spec_hash"],
            "summary": run["summary"],
            "owned": p.parent.name == mine,
        })
    return sorted(out, key=lambda r: r["created_at"], reverse=True)


@router.get("/backtests/{backtest_id}")
def get_gold_backtest(account: Account, backtest_id: str):
    _enabled()
    if not re.fullmatch(r"GOLD-[A-F0-9]{10}", backtest_id):
        raise HTTPException(404, "Gold backtest not found.")
    path = _shared_run_path(backtest_id)
    if path is None:
        raise HTTPException(404, "Gold backtest not found.")
    return {**json.loads(path.read_text()), "owned": path.parent.name == _owner(account)}


@router.delete("/backtests/{backtest_id}")
def delete_gold_backtest(account: Account, backtest_id: str):
    _enabled()
    if not re.fullmatch(r"GOLD-[A-F0-9]{10}", backtest_id):
        raise HTTPException(404, "Gold backtest not found.")
    path = _bt_dir(_owner(account)) / f"{backtest_id}.json"
    if not path.exists():
        raise HTTPException(404, "Gold backtest not found.")
    path.unlink()
    return {"deleted": backtest_id}


class GoldOptionsStraddleRequest(BaseModel):
    start_date: date
    end_date: date
    entry_time_ist: str = Field(default="22:00", pattern=r"^\d{2}:\d{2}$")
    exit_time_ist: str | None = Field(default="09:00", pattern=r"^\d{2}:\d{2}$")
    exit_next_day: bool = True
    weekdays: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5, 6])
    lots_per_leg: int = Field(default=100, ge=1, le=100_000)
    initial_capital_usd: float = Field(default=100.0, gt=0, le=10_000_000)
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
        if self.tp_unit == "percent" and self.tp_value > 100:
            raise ValueError("Take profit cannot exceed 100% of entry premium.")
        if self.breakeven_activation_unit == "percent" and self.breakeven_activation_usd > 100:
            raise ValueError("Breakeven activation percentage cannot exceed 100% of TP.")
        if self.trailing_activation_unit == "percent" and self.trailing_activation_usd > 100:
            raise ValueError("Trailing activation percentage cannot exceed 100% of TP.")
        if self.trailing_offset_unit == "percent" and self.trailing_offset_usd > 100:
            raise ValueError("Trailing offset percentage from peak must be between 0% and 100%.")
        return self


@router.get("/options/straddle-dates")
async def gold_options_straddle_dates(account: Account):
    _enabled()
    return await get_gold_options_straddle_dates()


@router.get("/options/chain")
async def gold_options_chain(
    account: Account,
    expiry_mode: Literal["daily", "next_day", "weekly"] = "daily",
):
    _enabled()
    return await get_options_preview(account, symbol="XAUT", expiry_mode=expiry_mode)


async def _save_options_run(db, account, body: "GoldOptionsStraddleRequest", result: dict) -> str | None:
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
            await backtest_repository.save(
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
        return code
    except SQLAlchemyError as exc:
        logger.warning("Could not save gold options backtest: %s", exc)
        return None


@router.post("/options/straddle-backtest")
async def gold_options_straddle_backtest(account: Account, db: Database, body: GoldOptionsStraddleRequest):
    _enabled()
    if body.end_date < body.start_date:
        raise HTTPException(422, "End date must be on or after start date.")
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
    result = await run_gold_options_straddle_backtest(cfg)
    code = await _save_options_run(db, account, body, result)
    return {**result, "backtest_id": code} if code else result
