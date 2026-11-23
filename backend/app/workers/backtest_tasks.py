import asyncio
from pathlib import Path
from tempfile import TemporaryDirectory

from redis import Redis

from app.backtesting.btc_straddle import summarize_inr
from app.core.config import settings
from app.db.database import sessions
from app.schemas.backtest_schemas import (
    StraddleBacktestRequest,
    StraddleSummaryRequest,
    StraddleSweepRequest,
)
from app.services.backtest_services import run, run_straddle
from app.services.option_archive_services import ROOT
from app.strategies.btc_atm_straddle import StraddleRules, exit_limit_points
from app.workers.worker import worker
from scripts.sweep_straddle import run as run_sweep


@worker.task
def backtest(*args):
    async def process():
        async with sessions.begin() as session:
            return await run(session, *args)

    return asyncio.run(process())


@worker.task(track_started=True)
def backtest_straddle(options):
    async def process():
        request = StraddleBacktestRequest.model_validate(options)
        async with sessions.begin() as session:
            return await run_straddle(session, request)

    return asyncio.run(process())


@worker.task(track_started=True)
def backtest_straddle_summary(options):
    request = StraddleSummaryRequest.model_validate(options)
    rules = StraddleRules(
        max_exit_points=exit_limit_points(request.lot_size, request.max_exit_usd),
        entry_time=request.entry_time,
        exit_time=request.exit_time,
        stop_loss={"unit": "points", "value": request.stop_loss_points},
        take_profit={"unit": "points", "value": request.take_profit_points},
    )
    return asyncio.run(
        summarize_inr(
            request.start_date,
            request.end_date,
            request.entry_time,
            rules,
            request.lot_size,
        )
    )


@worker.task(bind=True, track_started=True)
def backtest_straddle_sweep(self, options):
    request = StraddleSweepRequest.model_validate(options)
    with TemporaryDirectory() as directory:
        output = Path(directory) / "results.csv.gz"
        arguments = request.model_dump(
            exclude={"start_date", "end_date", "stop_loss_points", "take_profit_points"}
        )
        result = asyncio.run(
            run_sweep(
                ROOT.resolve(),
                request.start_date,
                request.end_date,
                output,
                stop_loss=request.stop_loss_points,
                take_profit=request.take_profit_points,
                base_url=settings.delta_url,
                progress=lambda message: self.update_state(
                    state="STARTED", meta={"progress": message}
                ),
                **arguments,
            )
        )
        with Redis.from_url(settings.redis_url) as redis:
            redis.setex(
                f"straddle-sweep:{self.request.id}",
                worker.conf.result_expires,
                output.read_bytes(),
            )
    return result
