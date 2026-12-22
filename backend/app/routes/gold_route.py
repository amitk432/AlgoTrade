"""Gold (XAUT) workspace API: instrument, market quote, data coverage, Gold backtesting and paper algos.

Read-mostly + owner-scoped Gold backtests & paper trading drafts (file-backed under gold-data/).
There is no route that can place, edit, or cancel a live Gold exchange order.
"""

import asyncio
import json
import re
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Header, HTTPException
from fastapi.responses import JSONResponse, Response

from app.backtesting.gold_options_straddle import (
    get_gold_options_straddle_dates,
)
from app.core.config import settings
from app.core.exceptions import InsufficientHistory
from app.core.security import Account
from app.db.dependencies import Database
from app.gold import data
from app.gold.instruments import GOLD_SYMBOLS, load_spec
from app.gold.strategy import (
    TEMPLATES,
)
from app.repositories import backtest_repository
from app.routes.market_route import get_options_preview
from app.services.backtest_timelines import read_day
from app.services.gold_options_runs import GoldOptionsStraddleRequest, run_options
from app.services.gold_perpetual_runs import (
    GoldBacktestRequest,
    GoldFiboSplitRequest,
    GoldMtfBacktestRequest,
    _bt_dir,
    run_fibo_split_mtf,
    run_perpetual,
    run_perpetual_mtf,
)
from app.services.portfolio_services import owner_key_for

router = APIRouter(prefix="/gold")


def _owner(account) -> str:
    return owner_key_for(account).replace(":", "-")


def _enabled() -> None:
    if not settings.gold_enabled:
        raise HTTPException(404, "Gold workspace is disabled (GOLD_ENABLED=false)")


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
            first, last = data.series_bounds(snap, "trade")
            if first is not None:
                start_date = datetime.fromtimestamp(int(first), UTC).strftime("%Y-%m-%d")
                end_date = datetime.fromtimestamp(int(last), UTC).strftime("%Y-%m-%d")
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


@router.post("/backtest/refresh", status_code=202)
def refresh_gold(account: Account, symbol: str = "XAUTUSD"):
    _enabled()
    if symbol not in GOLD_SYMBOLS:
        raise HTTPException(400, "Unknown Gold symbol")
    from app.routes.backtest_route import _enqueue_or_local
    from app.workers.backtest_tasks import refresh_gold_archive
    return {"job_id": _enqueue_or_local(refresh_gold_archive, args=[symbol])}


@router.post("/backtest")
def run_gold_backtest_endpoint(account: Account, body: GoldBacktestRequest, prefer: str = Header("")):
    _enabled()
    if body.symbol not in GOLD_SYMBOLS:
        raise HTTPException(400, "unknown gold symbol")
    if body.end_date < body.start_date:
        raise HTTPException(422, "End date must be on or after start date.")
    if settings.low_memory_mode or prefer == "respond-async":
        from app.routes.backtest_route import _enqueue_or_local
        from app.workers.backtest_tasks import backtest_gold_perpetual

        # Indicators require full bar arrays. Minute candles stream separately.
        minutes = ((body.end_date - body.start_date).days + 11) * 1440
        if settings.low_memory_mode and minutes / body.signal_tf_min > 100_000:
            raise HTTPException(422, "Over 100,000 signal bars including warmup. Shorten the range or increase the timeframe.")
        job_id = _enqueue_or_local(backtest_gold_perpetual, args=[body.model_dump(mode="json"), _owner(account)])
        return JSONResponse({"job_id": job_id}, status_code=202)
    return run_perpetual(_owner(account), body)


@router.post("/backtest/mtf")
def run_gold_mtf_backtest_endpoint(account: Account, body: GoldMtfBacktestRequest):
    _enabled()
    if body.symbol not in GOLD_SYMBOLS:
        raise HTTPException(400, "unknown gold symbol")
    if body.end_date < body.start_date:
        raise HTTPException(422, "End date must be on or after start date.")
    if (body.end_date - body.start_date).days > 1100 and any(tf < 15 for tf in body.timeframes):
        raise HTTPException(422, "Multi-timeframe compare with <15m candles is capped at 3 years per request.")
    return run_perpetual_mtf(_owner(account), body)


@router.post("/backtest/fibo-split")
def run_gold_fibo_split_endpoint(account: Account, body: GoldFiboSplitRequest):
    _enabled()
    if body.symbol not in GOLD_SYMBOLS:
        raise HTTPException(400, "unknown gold symbol")
    if body.end_date < body.start_date:
        raise HTTPException(422, "End date must be on or after start date.")
    if (body.end_date - body.start_date).days > 1100 and any(tf < 15 for tf in body.timeframes):
        raise HTTPException(422, "Split-entry Fibo with <15m candles is capped at 3 years per request.")
    return run_fibo_split_mtf(body)


@router.post("/backtest/swing-reversal")
def run_gold_swing_reversal_endpoint(account: Account, body: dict):
    from app.gold.swing_reversal import SwingReversalRequest, run_swing_reversal

    _enabled()
    req = SwingReversalRequest.model_validate(body)
    if req.symbol.upper() not in GOLD_SYMBOLS:
        raise HTTPException(400, "unknown gold symbol")
    if req.end_date < req.start_date:
        raise HTTPException(422, "End date must be on or after start date.")
    return run_swing_reversal(req)


def _shared_run_path(backtest_id: str) -> Path | None:
    """Saved runs are shared across users: find the file in whichever owner folder holds it."""
    return next((settings.gold_data_dir / "backtests").glob(f"*/{backtest_id}.json"), None)


def _owner_user_id(folder_name: str) -> int | None:
    if folder_name.startswith("user_"):
        raw = folder_name[5:]
        if raw.isdigit():
            return int(raw)
    return None


@router.get("/backtests")
async def list_gold_backtests(account: Account, db: Database):
    _enabled()
    root = settings.gold_data_dir / "backtests"
    if not root.is_dir():
        return []
    mine = _owner(account)
    files = list(root.glob("*/*.json"))
    user_ids = {uid for p in files if (uid := _owner_user_id(p.parent.name)) is not None}
    creators = await backtest_repository.creators_by_user_id(db, user_ids)
    out = []
    for p in files:
        meta = p.with_suffix(".meta")
        run = json.loads((meta if meta.exists() else p).read_text())
        uid = _owner_user_id(p.parent.name)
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
            "run_by": backtest_repository.run_by_payload(uid, creators),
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
    path.with_suffix(".meta").unlink(missing_ok=True)
    return {"deleted": backtest_id}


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


@router.post("/options/straddle-backtest")
async def gold_options_straddle_backtest(account: Account, db: Database, body: GoldOptionsStraddleRequest, prefer: str = Header("")):
    _enabled()
    if settings.low_memory_mode or prefer == "respond-async":
        from app.routes.backtest_route import _enqueue_or_local
        from app.workers.backtest_tasks import backtest_gold_options

        job_id = await asyncio.to_thread(
            _enqueue_or_local, backtest_gold_options,
            args=[body.model_dump(mode="json"), account.id if account else None],
        )
        return JSONResponse({"job_id": job_id}, status_code=202)
    try:
        return await run_options(db, account, body)
    except InsufficientHistory as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/options/{backtest_id}/timeline/{day}")
async def gold_timeline(account: Account, db: Database, backtest_id: str, day: date):
    _enabled()
    bars = await read_day(db, backtest_id, day)
    if bars is None:
        raise HTTPException(404, "No timeline found for this session.")
    return Response(bars, media_type="application/json", headers={"Content-Encoding": "gzip"})
