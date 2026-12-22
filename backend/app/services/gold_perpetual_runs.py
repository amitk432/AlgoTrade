"""Gold perpetual replay and file-backed saved runs."""
import hashlib
import json
import re
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.core.config import settings
from app.gold import data
from app.gold.bars import aggregate
from app.gold.engine import run_backtest
from app.gold.instruments import load_spec
from app.gold.metrics import regime_breakdown, summarize
from app.gold.strategy import Costs, Level, Session, Sizing, StrategySpec, Trailing


def _bt_dir(owner: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", owner):
        raise ValueError("invalid owner key")
    return settings.gold_data_dir / "backtests" / owner


def _write_json(path: Path, obj: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    with tmp.open("w") as output:
        json.dump(obj, output, default=str, separators=(",", ":"))
    tmp.replace(path)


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


def run_perpetual(owner: str, body: GoldBacktestRequest, *, progress=None):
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

    trade_rows = data.ReplaySeries(snap, "trade", warmup_start_s, end_s)
    if not any(start_s <= row[0] < end_s for row in trade_rows):
        raise HTTPException(422, f"No 1-minute candle bars available between {body.start_date} and {body.end_date}.")
    mark_map = data.ReplayMarks(data.ReplaySeries(snap, "mark", start_s, end_s))
    funding_rows = data.ReplaySeries(snap, "funding", warmup_start_s, end_s)
    res = run_backtest(spec, inst, trade_rows, mark_map, funding_rows, start_s, end_s, progress=progress)
    summary = summarize(res)
    now_iso = datetime.now(UTC).isoformat()
    run_id = "GOLD-" + hashlib.sha256(f"{owner}|{spec.hash}|{body.start_date}|{body.end_date}|{now_iso}".encode()).hexdigest()[:10].upper()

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
        "regimes": regime_breakdown(res.trades, aggregate(data.ReplaySeries(snap, "trade", start_s - 60 * 86400, end_s), 1440)),
        "equity_curve": [{"time": int(t), "equity_usd": round(float(eq), 2)} for t, eq in res.equity_curve],
        "daily_equity": [{"date": d, "equity_usd": round(float(eq), 2)} for d, eq in res.daily_equity],
        "trades": [t.to_json() for t in res.trades],
    }
    if body.save_run:
        path = _bt_dir(owner) / f"{run_id}.json"
        _write_json(path, payload)
        _write_json(path.with_suffix(".meta"), {
            k: payload[k] for k in ("backtest_id", "title", "created_at", "symbol", "start_date", "end_date",
                                    "spec", "spec_hash", "summary")
        })
    return payload


class GoldMtfBacktestRequest(GoldBacktestRequest):
    """Run one Gold strategy template across multiple timeframes in a single comparison."""

    timeframes: list[int] = Field(default_factory=lambda: [15, 60, 240, 1440], min_length=2, max_length=6)
    save_run: bool = False


def run_perpetual_mtf(owner: str, body: GoldMtfBacktestRequest) -> dict:
    from app.gold.bars import SUPPORTED_TF_MIN

    tfs = sorted({int(tf) for tf in body.timeframes})
    if len(tfs) < 1 or any(tf not in SUPPORTED_TF_MIN for tf in tfs):
        raise HTTPException(422, "Provide supported timeframes (e.g. 5, 15, 30, 60, 120, 240, 1440).")
    results = []
    for tf in tfs:
        confirm_tf = body.confirm_tf_min
        if confirm_tf is not None and confirm_tf < tf:
            confirm_tf = None
        sub = GoldBacktestRequest(
            **{
                **body.model_dump(exclude={"timeframes", "signal_tf_min", "confirm_tf_min", "title"}),
                "signal_tf_min": tf,
                "confirm_tf_min": confirm_tf,
                "title": f"{body.title or body.template} · {tf}m",
            }
        )
        run = run_perpetual(owner, sub)
        s = run["summary"]
        results.append({
            "timeframe_min": tf,
            "confirm_tf_min": confirm_tf,
            "backtest_id": run["backtest_id"] if body.save_run else None,
            "trades": s["trades"],
            "win_rate_pct": s["win_rate_pct"],
            "profit_factor": s["profit_factor"],
            "net_pnl_usd": s["net_pnl_usd"],
            "total_return_pct": s["total_return_pct"],
            "max_drawdown_pct": s["max_drawdown_pct"],
            "sharpe": s["sharpe"],
            "fees_usd": s["fees_usd"],
            "funding_usd": s["funding_usd"],
            "expectancy_usd": s["expectancy_usd"],
            "skips": s["skips"],
        })
    return {
        "symbol": body.symbol,
        "template": body.template,
        "params": body.params,
        "start_date": body.start_date.isoformat(),
        "end_date": body.end_date.isoformat(),
        "results": results,
    }


class GoldFiboSplitRequest(BaseModel):
    """Split-entry Fibonacci Golden Zone (0.50 + 0.618) multi-timeframe backtest."""

    symbol: str = "XAUTUSD"
    start_date: date
    end_date: date
    timeframes: list[int] = Field(default_factory=lambda: [1, 5, 15, 30, 60, 240], min_length=1, max_length=8)
    lookback: int = Field(default=50, ge=5, le=300)
    level_1: float = Field(default=0.50, gt=0.1, lt=0.9)
    level_2: float = Field(default=0.618, gt=0.15, lt=0.95)
    sl_buffer_pct: float = Field(default=0.05, ge=0.0, le=0.5)
    min_swing_pct: float = Field(default=0.25, ge=0.01, le=10.0)
    direction: Literal["both", "long", "short"] = "both"
    capital_usd: float = Field(default=1000.0, gt=0, le=10_000_000)
    leverage: float = Field(default=10.0, gt=0, le=20)
    risk_pct: float = Field(default=1.0, gt=0.05, le=5.0)
    pending_expire_bars: int = Field(default=12, ge=1, le=200)
    slippage_ticks: float = Field(default=1.0, ge=0, le=100)
    fee_multiplier: float = Field(default=1.0, ge=0, le=10)
    maker_entry: bool = True


def run_fibo_split_mtf(body: GoldFiboSplitRequest) -> dict:
    from app.gold.bars import SUPPORTED_TF_MIN
    from app.gold.fibo_split import run_fibo_split

    if body.level_1 >= body.level_2:
        raise HTTPException(422, "level_1 (e.g. 0.50) must be less than level_2 (e.g. 0.618).")
    tfs = sorted({int(tf) for tf in body.timeframes})
    if any(tf not in SUPPORTED_TF_MIN for tf in tfs):
        raise HTTPException(422, "Provide supported timeframes (e.g. 5, 15, 30, 60, 120, 240, 1440).")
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
    rows = list(data.ReplaySeries(snap, "trade", warmup_start_s, end_s))
    if not any(start_s <= r[0] < end_s for r in rows):
        raise HTTPException(422, f"No 1-minute candle bars available between {body.start_date} and {body.end_date}.")

    results = [
        run_fibo_split(
            inst,
            rows,
            start_s,
            end_s,
            tf_min=tf,
            lookback=body.lookback,
            level_1=body.level_1,
            level_2=body.level_2,
            sl_buffer_pct=body.sl_buffer_pct,
            min_swing_pct=body.min_swing_pct,
            direction_mode=body.direction,
            capital_usd=body.capital_usd,
            leverage=body.leverage,
            risk_pct=body.risk_pct,
            pending_expire_bars=body.pending_expire_bars,
            slippage_ticks=body.slippage_ticks,
            fee_multiplier=body.fee_multiplier,
            maker_entry=body.maker_entry,
        )
        for tf in tfs
    ]
    return {
        "symbol": body.symbol,
        "snapshot_id": snap["id"],
        "start_date": body.start_date.isoformat(),
        "end_date": body.end_date.isoformat(),
        "config": body.model_dump(mode="json"),
        "results": results,
    }
