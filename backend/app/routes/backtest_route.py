import asyncio
import logging
import socket
import threading
import time
from json import dumps, loads
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from celery.result import AsyncResult
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response, StreamingResponse
from kombu.exceptions import OperationalError as KombuOperationalError
from redis import Redis
from redis.exceptions import RedisError

from app.backtesting.btc_straddle import (
    build_straddle_rules,
    replay_day_timeline,
    straddle_entry_reference,
)
from app.core.config import settings
from app.core.exceptions import InsufficientHistory
from app.core.security import Account
from app.db.dependencies import Database
from app.repositories import backtest_repository
from app.schemas.backtest_schemas import (
    StraddleBacktestRequest,
    StraddleDayTimelineRequest,
    StraddleEntryPreviewRequest,
    StraddleSummaryRequest,
    StraddleSweepRequest,
)
from app.services import backtest_services
from app.services.backtest_exports import export_path
from app.workers.backtest_tasks import (
    backtest_straddle,
    backtest_straddle_summary,
    backtest_straddle_sweep,
)
from app.workers.worker import _local_progress, worker

router = APIRouter(prefix="/backtests")
logger = logging.getLogger(__name__)

_LOCAL_JOBS: dict[str, dict] = {}


def _broker_reachable() -> bool:
    parsed = urlsplit(settings.redis_url)
    host = parsed.hostname or "localhost"
    port = parsed.port or 6379
    try:
        with socket.create_connection((host, port), timeout=0.25):
            return True
    except OSError:
        return False


def _run_local_job(task_fn, *, args: list, kwargs: dict, task_id: str) -> None:
    _LOCAL_JOBS[task_id] = {"status": "STARTED", "progress": "Running locally…"}

    def _on_progress(state, meta):
        progress = meta.get("progress") if isinstance(meta, dict) else meta
        _LOCAL_JOBS[task_id] = {
            "status": state or "STARTED",
            "progress": progress,
        }

    _local_progress.callback = _on_progress
    task_fn.push_request(id=task_id)
    try:
        res = task_fn.run(*args, **kwargs)
        if isinstance(res, dict):
            payload = dict(res)
            payload.setdefault("backtest_id", task_id)
            _LOCAL_JOBS[task_id] = {"status": "SUCCESS", "result": payload, "backtest_id": payload["backtest_id"]}
        else:
            _LOCAL_JOBS[task_id] = {"status": "SUCCESS", "result": res, "backtest_id": task_id}
    except Exception as exc:
        logger.warning("Local backtest execution failed for %s: %s", task_id, exc, exc_info=True)
        _LOCAL_JOBS[task_id] = {"status": "FAILURE", "error": str(exc)}
    finally:
        task_fn.pop_request()
        _local_progress.callback = None


def _enqueue_or_local(task_fn, *, args: list, kwargs: dict | None = None, task_id: str | None = None) -> str:
    job_id = task_id or str(uuid4())
    kw = kwargs or {}
    if _broker_reachable():
        try:
            job = task_fn.apply_async(args=args, kwargs=kw, task_id=job_id)
            return str(job.id)
        except (KombuOperationalError, RedisError, OSError, RuntimeError) as exc:
            logger.warning("Broker failed to enqueue %s: %s", job_id, exc)
    if settings.low_memory_mode:
        raise HTTPException(503, "Backtest queue unavailable. Please retry later.")
    _LOCAL_JOBS[job_id] = {"status": "PENDING", "progress": "Starting local run…"}
    threading.Thread(
        target=_run_local_job,
        kwargs={"task_fn": task_fn, "args": args, "kwargs": kw, "task_id": job_id},
        daemon=True,
    ).start()
    return job_id


def _archive_end_stamp() -> str:
    try:
        dates = backtest_services.straddle_dates()
        return str(dates.get("end_date") or "")
    except (InsufficientHistory, OSError):
        return ""


@router.get("/completeness")
def archive_completeness():
    try:
        return backtest_services.archive_completeness()
    except InsufficientHistory as error:
        raise HTTPException(422, str(error)) from error


@router.post("/btc-atm-straddle", status_code=202)
def enqueue_straddle(request: StraddleBacktestRequest):
    return {"job_id": _enqueue_or_local(backtest_straddle, args=[request.model_dump(mode="json")])}


@router.get("/btc-atm-straddle/dates")
def get_straddle_dates():
    return backtest_services.straddle_dates()


@router.post("/btc-atm-straddle/entry-reference")
def get_straddle_entry_reference(request: StraddleEntryPreviewRequest):
    try:
        return straddle_entry_reference(
            request.start_date, request.end_date, request, request.weekdays
        )
    except InsufficientHistory:
        return None


@router.post("/btc-atm-straddle/day-timeline")
async def straddle_day_timeline(
    request: StraddleDayTimelineRequest,
    db: Database,
    account: Account,
):
    spec: StraddleSummaryRequest | StraddleDayTimelineRequest = request
    if request.backtest_id:
        saved = await backtest_repository.shared_by_code(db, request.backtest_id, include_blobs=False)
        if saved and saved.params_json:
            try:
                spec = StraddleSummaryRequest.model_validate(loads(saved.params_json))
            except ValueError:
                spec = request
    rules = build_straddle_rules(spec)
    try:
        replay = replay_day_timeline(
            request.date,
            spec.entry_time,
            rules,
            spec.lot_size,
            rebalance_on_imbalance=spec.rebalance_on_imbalance,
            fee_bps=spec.fee_bps,
            slippage_points=spec.slippage_points,
            interval_seconds=180,
            target_entry_ist=request.entry_ist,
        )
        # The replay coroutine performs synchronous DuckDB work.
        return await asyncio.to_thread(asyncio.run, replay)
    except InsufficientHistory as error:
        raise HTTPException(404, str(error)) from error


@router.post("/btc-atm-straddle/summary", status_code=202)
async def enqueue_straddle_summary(
    request: StraddleSummaryRequest,
    db: Database,
    account: Account,
    force_rerun: bool = Query(default=False),
):
    del force_rerun  # Always run fresh; saved runs remain accessible in Saved Backtests.
    params = request.model_dump(mode="json")
    params_hash = backtest_repository.compute_params_hash(
        "manual", params, data_end=await asyncio.to_thread(_archive_end_stamp)
    )
    base_code = backtest_repository.generate_backtest_code("manual", params, params_hash)
    # Identical requests can both be queued before the first worker commits.
    # Reserve distinct job IDs, even after a previous saved run has been deleted.
    if settings.low_memory_mode:
        base_code = f"{base_code}-{uuid4().hex[:8]}"
    code = await backtest_repository.ensure_unique_code(db, base_code)
    job_id = await asyncio.to_thread(
        _enqueue_or_local, backtest_straddle_summary,
        args=[params],
        kwargs={
            "backtest_code": code,
            "params_hash": params_hash,
            "user_id": account.id if account else None,
        },
        task_id=code,
    )
    return {"job_id": job_id, "backtest_id": code, "cached": False}


@router.post("/btc-atm-straddle/sweep", status_code=202)
def enqueue_straddle_sweep(request: StraddleSweepRequest):
    return {"job_id": _enqueue_or_local(backtest_straddle_sweep, args=[request.model_dump(mode="json")])}


@router.get("/saved")
async def list_saved_backtests(
    db: Database,
    account: Account,
    mode: Literal["manual", "automation"] | None = Query(default=None),
    symbol: Annotated[str | None, Query(max_length=32)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
):
    rows = await backtest_repository.list_saved(db, mode=mode, symbol=symbol, limit=limit)
    creators = await backtest_repository.creators_by_user_id(
        db, {r.user_id for r in rows if r.user_id is not None}
    )
    return [
        {
            "backtest_id": r.backtest_code,
            "mode": r.mode,
            "title": r.title,
            "symbol": r.symbol,
            "net_pnl_usd": r.net_pnl_usd,
            "return_pct": r.return_pct,
            "drawdown_pct": r.drawdown_pct,
            "trades_count": r.trades_count,
            "created_at": r.created_at.isoformat(),
            "params": loads(r.params_json) if r.params_json else {},
            "owned": backtest_repository.is_owner(r, account),
            "run_by": backtest_repository.run_by_payload(r.user_id, creators),
        }
        for r in rows
    ]


def _saved_response(row, **metadata):
    """The worker already encoded the result. Avoid building and re-encoding a large object tree."""
    payload = row.result_json
    code = row.backtest_code
    if '"backtest_id":' not in payload:
        # Legacy reports predate the embedded identifier.
        payload = dumps({**loads(payload), "backtest_id": code})
    prefix = dumps({"backtest_id": code, **metadata})[:-1] + ',"result":'

    async def chunks():
        yield prefix
        for offset in range(0, len(payload), 65536):
            yield payload[offset:offset + 65536]
        yield "}"

    return StreamingResponse(chunks(), media_type="application/json")


@router.get("/saved/{backtest_id}")
async def get_saved_backtest(backtest_id: str, db: Database, account: Account):
    try:
        row = await backtest_repository.shared_by_code(db, backtest_id)
    except backtest_repository.RunTooLarge:
        raise HTTPException(413, f"Saved backtest '{backtest_id}' is too large to open. Re-run it over a shorter period.") from None
    if row is None or not row.result_json:
        raise HTTPException(404, f"Saved backtest '{backtest_id}' was not found.")
    return _saved_response(
        row,
        mode=row.mode,
        title=row.title,
        created_at=row.created_at.isoformat(),
        params=loads(row.params_json) if row.params_json else {},
        owned=backtest_repository.is_owner(row, account),
    )


@router.delete("/saved/{backtest_id}")
async def delete_saved_backtest(backtest_id: str, db: Database, account: Account):
    row = await backtest_repository.owned_by_code(db, backtest_id, account, include_blobs=False)
    if row is None:
        raise HTTPException(404, f"Saved backtest '{backtest_id}' was not found.")
    await db.delete(row)
    await db.flush()
    return {"deleted": backtest_id}


@router.get("/jobs/{job_id}/sweep-export")
def export_sweep(job_id: UUID):
    if settings.low_memory_mode:
        path = export_path(job_id)
        if not path.is_file() or time.time() - path.stat().st_mtime >= worker.conf.result_expires:
            raise HTTPException(404, "Sweep export is unavailable or has expired.")
        return FileResponse(path, media_type="text/csv", filename="straddle-sweep.csv",
                            headers={"Content-Encoding": "gzip", "Cache-Control": "no-store"})
    with Redis.from_url(settings.redis_url) as redis:
        csv = redis.get(f"straddle-sweep:{job_id}")
    if csv is None:
        raise HTTPException(404, "Sweep export is unavailable or has expired.")
    return Response(
        csv,
        media_type="text/csv",
        headers={
            "Content-Encoding": "gzip",
            "Content-Disposition": 'attachment; filename="straddle-sweep.csv"',
            "Cache-Control": "no-store",
        },
    )


def _job_metadata(job_id: str):
    if _broker_reachable():
        try:
            job = AsyncResult(job_id, app=worker)
            return job.state, job.info
        except (KombuOperationalError, RedisError, OSError, RuntimeError):
            pass
    return "PENDING", None


@router.get("/jobs/{job_id}")
async def status(job_id: str, db: Database, account: Account):
    local = _LOCAL_JOBS.get(job_id)
    if local:
        info = local.get("result")
        if not isinstance(info, dict) or not ("file_result" in info or "saved_code" in info):
            return local
        state = local["status"]
    else:
        state, info = await asyncio.to_thread(_job_metadata, job_id)
    if state == "SUCCESS" and isinstance(info, dict) and info.get("file_result"):
        path = export_path(UUID(job_id), json_result=True)
        if not path.is_file() or time.time() - path.stat().st_mtime >= worker.conf.result_expires:
            return {"status": "FAILURE", "error": "Job result has expired."}
        return FileResponse(path, media_type="application/json", headers={"Cache-Control": "no-store"})
    if state == "SUCCESS" and isinstance(info, dict) and "saved_code" not in info:
        res = dict(info)
        res.setdefault("backtest_id", job_id)
        return {"status": state, "result": res, "backtest_id": res["backtest_id"]}
    if state == "FAILURE" and isinstance(info, InsufficientHistory):
        return {"status": state, "error": str(info)}
    if state == "STARTED" and isinstance(info, dict):
        return {"status": state, "progress": info.get("progress")}
    if state == "PENDING" or (state == "SUCCESS" and isinstance(info, dict)):
        code = info["saved_code"] if state == "SUCCESS" else job_id
        try:
            saved = await backtest_repository.shared_by_code(db, code)
        except backtest_repository.RunTooLarge:
            return {"status": "FAILURE", "error": "This backtest result is too large to open. Re-run it over a shorter period."}
        if saved and saved.result_json:
            return _saved_response(saved, status="SUCCESS")
        if state == "SUCCESS":
            return {"status": "FAILURE", "error": "Saved backtest no longer available."}
    return {"status": state}
