import logging
import socket
import threading
from json import loads
from pathlib import Path
from secrets import token_urlsafe
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from celery.result import AsyncResult
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response
from kombu.exceptions import OperationalError as KombuOperationalError
from pydantic import BaseModel, Field
from redis import Redis
from redis.exceptions import RedisError

from app.backtesting.automation import EXPORT_ROOT, automation_dates, automation_plan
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
    OptionBuyingRequest,
    StraddleAutomationGrid,
    StraddleAutomationRequest,
    StraddleBacktestRequest,
    StraddleDayTimelineRequest,
    StraddleEntryPreviewRequest,
    StraddleSummaryRequest,
    StraddleSweepRequest,
)
from app.services import backtest_services
from app.services.automation_exports import finished_artifact
from app.services.automation_results import AutomationSort, run_page
from app.services.option_buying import run_option_buying_backtest
from app.services.quant_research import (
    build_parameter_heatmap,
    extract_trade_pnls,
    run_monte_carlo,
    run_walk_forward,
)
from app.workers.backtest_tasks import (
    backtest_straddle,
    backtest_straddle_automation,
    backtest_straddle_summary,
    backtest_straddle_sweep,
    export_straddle_automation,
)
from app.workers.worker import _local_progress, worker

router = APIRouter(prefix="/backtests")
download_router = APIRouter(prefix="/backtests")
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
            logger.info("Redis/Celery broker failed (%s); running %s locally in background thread.", exc, job_id)
    else:
        logger.info("Redis broker unreachable; running %s locally in background thread.", job_id)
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


async def _ensure_automation_artifacts(batch_id: str, db: Database) -> Path:
    directory = EXPORT_ROOT / batch_id
    report = directory / "result.json"
    runs_file = directory / "runs.jsonl.gz"
    if report.is_file() and runs_file.is_file():
        return directory
    row = await backtest_repository.by_code(db, batch_id)
    if row and row.result_json:
        EXPORT_ROOT.mkdir(exist_ok=True)
        directory.mkdir(exist_ok=True)
        if not report.is_file():
            report.write_text(row.result_json)
        if row.runs_gz and not runs_file.is_file():
            runs_file.write_bytes(row.runs_gz)
    if not report.is_file():
        raise HTTPException(404, "Automation results are unavailable.")
    return directory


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


@router.post("/option-buying")
def run_option_buying(request: OptionBuyingRequest, account: Account):
    del account
    try:
        return run_option_buying_backtest(request)
    except InsufficientHistory as error:
        raise HTTPException(422, str(error)) from error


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
    del account
    spec: StraddleSummaryRequest | StraddleDayTimelineRequest = request
    if request.backtest_id:
        saved = await backtest_repository.by_code(db, request.backtest_id)
        if saved and saved.params_json:
            try:
                spec = StraddleSummaryRequest.model_validate(loads(saved.params_json))
            except ValueError:
                spec = request
    rules = build_straddle_rules(spec)
    try:
        return await replay_day_timeline(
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
        "manual", params, data_end=_archive_end_stamp()
    )
    base_code = backtest_repository.generate_backtest_code("manual", params, params_hash)
    code = await backtest_repository.ensure_unique_code(db, base_code)
    job_id = _enqueue_or_local(
        backtest_straddle_summary,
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


@router.get("/automation/dates")
def get_automation_dates():
    try:
        return automation_dates()
    except InsufficientHistory as error:
        raise HTTPException(422, str(error)) from error


@router.post("/automation", status_code=202)
async def enqueue_automation(
    request: StraddleAutomationRequest,
    db: Database,
    account: Account,
    force_rerun: bool = Query(default=False),
):
    if not automation_plan(request)["configurations"]:
        raise HTTPException(422, "Choose an exit after entry and at or before expiry.")
    unused_threshold_keys = set()
    if request.stop_losses is None:
        unused_threshold_keys.update(("stop_losses", "stop_loss_unit"))
    else:
        unused_threshold_keys.add("stop_losses_usd")
    if request.take_profits is None:
        unused_threshold_keys.update(("take_profits", "take_profit_unit"))
    else:
        unused_threshold_keys.add("take_profits_usd")
    params = request.model_dump(mode="json", exclude=unused_threshold_keys)
    params_hash = backtest_repository.compute_params_hash(
        "automation", params, data_end=_archive_end_stamp()
    )
    del force_rerun  # Always run fresh; saved sweeps remain accessible in Saved Sweeps.
    base_code = backtest_repository.generate_backtest_code("automation", params, params_hash)
    code = await backtest_repository.ensure_unique_code(db, base_code)
    job_id = _enqueue_or_local(
        backtest_straddle_automation,
        args=[params],
        kwargs={
            "backtest_code": code,
            "params_hash": params_hash,
            "user_id": account.id if account else None,
        },
        task_id=code,
    )
    return {"job_id": job_id, "backtest_id": code, "cached": False}


@router.post("/automation/preview")
def preview_automation(request: StraddleAutomationGrid):
    return automation_plan(request)


@router.get("/automation/{batch_id}/runs")
async def automation_runs(
    batch_id: str,
    db: Database,
    offset: Annotated[int, Query(ge=0)] = 0,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    sort: AutomationSort = "run_id",
    direction: Literal["asc", "desc"] = "asc",
):
    directory = await _ensure_automation_artifacts(batch_id, db)
    report = directory / "result.json"
    runs_file = directory / "runs.jsonl.gz"
    total = loads(report.read_text())["combinations"]
    if not runs_file.is_file():
        raise HTTPException(404, "Automation run details file is unavailable.")
    rows = run_page(runs_file, offset, limit, sort, direction) if offset < total else []
    return {"total": total, "rows": rows}


@router.post("/automation/{batch_id}/export")
async def prepare_automation_export(
    batch_id: str,
    kind: Literal["zip", "xlsx"],
    db: Database,
    run_id: Annotated[int | None, Query(ge=1)] = None,
):
    await _ensure_automation_artifacts(batch_id, db)
    path = finished_artifact(batch_id, kind, run_id)
    if not (path.parent / "result.json").is_file():
        raise HTTPException(404, "Automation results are unavailable.")
    if not path.is_file():
        return {
            "job_id": export_straddle_automation.delay(batch_id, kind, run_id).id
        }
    token = token_urlsafe(32)
    with Redis.from_url(settings.redis_url) as redis:
        redis.setex(f"automation-download:{token}", 300, str(path))
    return {"url": f"/api/backtests/automation-download/{token}"}


@router.get("/saved")
async def list_saved_backtests(
    db: Database,
    mode: Literal["manual", "automation"] | None = Query(default=None),
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
):
    rows = await backtest_repository.list_saved(db, mode=mode, limit=limit)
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
        }
        for r in rows
    ]


@router.get("/saved/{backtest_id}")
async def get_saved_backtest(backtest_id: str, db: Database):
    row = await backtest_repository.by_code(db, backtest_id)
    if row is None or not row.result_json:
        raise HTTPException(404, f"Saved backtest '{backtest_id}' was not found.")
    if row.mode == "automation":
        await _ensure_automation_artifacts(backtest_id, db)
    result = loads(row.result_json)
    result["backtest_id"] = row.backtest_code
    return {
        "backtest_id": row.backtest_code,
        "mode": row.mode,
        "title": row.title,
        "created_at": row.created_at.isoformat(),
        "params": loads(row.params_json) if row.params_json else {},
        "result": result,
    }


@router.delete("/saved/{backtest_id}")
async def delete_saved_backtest(backtest_id: str, db: Database):
    row = await backtest_repository.by_code(db, backtest_id)
    if row is None:
        raise HTTPException(404, f"Saved backtest '{backtest_id}' was not found.")
    await db.delete(row)
    await db.flush()
    return {"deleted": backtest_id}


@download_router.get("/automation-download/{token}")
def automation_download(token: str):
    with Redis.from_url(settings.redis_url) as redis:
        value = redis.get(f"automation-download:{token}")
    if value is None:
        raise HTTPException(404, "Download link has expired.")
    path = Path(value.decode())
    if not path.is_file():
        raise HTTPException(404, "Export is unavailable.")
    return FileResponse(
        path, filename=path.name, headers={"Cache-Control": "private, no-store"}
    )


@router.get("/jobs/{job_id}/sweep-export")
def export_sweep(job_id: UUID):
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


@router.get("/jobs/{job_id}")
async def status(job_id: str, db: Database):
    if job_id in _LOCAL_JOBS:
        return _LOCAL_JOBS[job_id]
    state = "PENDING"
    if _broker_reachable():
        try:
            job = AsyncResult(job_id, app=worker)
            state = job.state
            if state == "SUCCESS" and isinstance(job.result, dict):
                res = dict(job.result)
                res.setdefault("backtest_id", job_id)
                return {"status": state, "result": res, "backtest_id": res["backtest_id"]}
            if state == "FAILURE" and isinstance(job.result, InsufficientHistory):
                return {"status": state, "error": str(job.result)}
            if state == "STARTED" and isinstance(job.info, dict):
                return {"status": state, "progress": job.info.get("progress")}
        except (KombuOperationalError, RedisError, OSError, RuntimeError):
            state = "PENDING"
    if state == "PENDING":
        persisted = EXPORT_ROOT / job_id / "result.json"
        if persisted.is_file():
            res = loads(persisted.read_text())
            res.setdefault("backtest_id", job_id)
            return {"status": "SUCCESS", "result": res, "backtest_id": res["backtest_id"]}
        saved = await backtest_repository.by_code(db, job_id)
        if saved and saved.result_json:
            res = loads(saved.result_json)
            res["backtest_id"] = saved.backtest_code
            return {"status": "SUCCESS", "result": res, "backtest_id": saved.backtest_code}
    return {"status": state}


class MonteCarloRequest(BaseModel):
    backtest_id: str = Field(min_length=2, max_length=120)
    simulations: int = Field(default=1000, ge=100, le=5000)
    seed: int = Field(default=42, ge=0, le=1_000_000)


class WalkForwardRequest(BaseModel):
    backtest_id: str = Field(min_length=2, max_length=120)
    folds: int = Field(default=4, ge=2, le=10)
    in_sample_ratio: float = Field(default=0.7, ge=0.4, le=0.9)


@router.post("/monte-carlo")
async def monte_carlo_analysis(request: MonteCarloRequest, db: Database, account: Account):
    del account
    saved = await backtest_repository.by_code(db, request.backtest_id)
    if saved is None or not saved.result_json:
        raise HTTPException(404, "Saved backtest not found.")
    capital, pnls = extract_trade_pnls(loads(saved.result_json))
    try:
        return run_monte_carlo(pnls, capital, request.simulations, request.seed)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/walk-forward")
async def walk_forward_analysis(request: WalkForwardRequest, db: Database, account: Account):
    del account
    saved = await backtest_repository.by_code(db, request.backtest_id)
    if saved is None or not saved.result_json:
        raise HTTPException(404, "Saved backtest not found.")
    capital, pnls = extract_trade_pnls(loads(saved.result_json))
    try:
        return run_walk_forward(pnls, capital, request.folds, request.in_sample_ratio)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/automation/{batch_id}/heatmap")
async def automation_heatmap(
    batch_id: str,
    db: Database,
    account: Account,
    x_axis: Literal["entry_time", "exit_time", "stop_loss", "take_profit"] = "entry_time",
    y_axis: Literal["entry_time", "exit_time", "stop_loss", "take_profit"] = "exit_time",
    metric: Literal["return_pct", "sharpe_ratio", "net_pnl_usd", "max_drawdown_pct"] = "return_pct",
):
    del account
    directory = await _ensure_automation_artifacts(batch_id, db)
    try:
        return build_parameter_heatmap(directory / "runs.jsonl.gz", x_axis, y_axis, metric)
    except FileNotFoundError as exc:
        raise HTTPException(404, str(exc)) from exc
