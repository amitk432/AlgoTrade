from uuid import UUID

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from redis import Redis
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.exceptions import InsufficientHistory
from app.db.dependencies import Database
from app.repositories.strategy_repository import get
from app.schemas.backtest_schemas import (
    BacktestView,
    StraddleBacktestRequest,
    StraddleSummaryRequest,
    StraddleSweepRequest,
)
from app.services import backtest_services
from app.strategies.btc_atm_straddle import KIND
from app.workers.backtest_tasks import (
    backtest,
    backtest_straddle,
    backtest_straddle_summary,
    backtest_straddle_sweep,
)

router = APIRouter(prefix="/backtests")


@router.get("", response_model=list[BacktestView])
async def history(session: Database):
    return await backtest_services.history(session)


@router.post("", status_code=202)
async def enqueue(
    strategy_id: int, symbol: str, start: int, end: int, session: Database
):
    duration = end - start
    if not 0 < duration <= 90 * 86400:
        raise HTTPException(422, "Choose 21 hours to 90 days")
    if duration <= 20 * 3600:
        strategy = await get(session, strategy_id)
        if strategy is None or strategy.kind != KIND:
            raise HTTPException(422, "Choose 21 hours to 90 days")
    job = await run_in_threadpool(backtest.delay, strategy_id, symbol, start, end)
    return {"job_id": job.id}


@router.post("/btc-atm-straddle", status_code=202)
def enqueue_straddle(request: StraddleBacktestRequest):
    job = backtest_straddle.delay(request.model_dump(mode="json"))
    return {"job_id": job.id}


@router.post("/btc-atm-straddle/summary", status_code=202)
def enqueue_straddle_summary(request: StraddleSummaryRequest):
    job = backtest_straddle_summary.delay(request.model_dump(mode="json"))
    return {"job_id": job.id}


@router.post("/btc-atm-straddle/sweep", status_code=202)
def enqueue_straddle_sweep(request: StraddleSweepRequest):
    job = backtest_straddle_sweep.delay(request.model_dump(mode="json"))
    return {"job_id": job.id}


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
def status(job_id: str):
    job = backtest.AsyncResult(job_id)
    state = job.state
    if state == "SUCCESS" and isinstance(job.result, dict):
        return {"status": state, "result": job.result}
    if state == "FAILURE" and isinstance(job.result, InsufficientHistory):
        return {"status": state, "error": str(job.result)}
    if state == "STARTED" and isinstance(job.info, dict):
        return {"status": state, "progress": job.info.get("progress")}
    return {"status": state}
