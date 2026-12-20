import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from uuid import UUID

from fastapi import HTTPException
from redis import Redis

from app.backtesting.btc_straddle import (
    INR_PER_USD,
    build_straddle_rules,
    summarize_inr,
)
from app.core.config import settings
from app.core.exceptions import InsufficientHistory
from app.db.database import sessions
from app.repositories import backtest_repository
from app.schemas.backtest_schemas import (
    StraddleBacktestRequest,
    StraddleSummaryRequest,
    StraddleSweepRequest,
)
from app.services.backtest_exports import expire_exports, export_path
from app.services.backtest_services import run_straddle
from app.services.tick_preflight import (
    straddle_session_coverage,
    timed_windows,
)
from app.workers.worker import worker
from scripts.sweep_straddle import run as run_sweep


async def _persist_backtest_record(
    *,
    backtest_code: str,
    mode: str,
    params_hash: str,
    user_id: int | None,
    params: dict,
    result: dict,
    return_pct: float,
    drawdown_pct: float,
    net_pnl_usd: float | None,
    trades_count: int,
    runs_gz: bytes | None = None,
) -> None:
    encoded = json.dumps(result, separators=(",", ":"))
    if len(encoded) > backtest_repository.MAX_OPEN_RESULT_BYTES:
        raise InsufficientHistory("Result too large to save. Use a shorter backtest range.")
    async with sessions.begin() as db:
        existing = await backtest_repository.by_code(db, backtest_code, include_blobs=False)
        title = backtest_repository.build_title(mode, params)
        if existing is not None:
            existing.result_json = encoded
            existing.return_pct = return_pct
            existing.drawdown_pct = drawdown_pct
            existing.net_pnl_usd = net_pnl_usd
            existing.trades_count = trades_count
            if runs_gz is not None:
                existing.runs_gz = runs_gz
            return
        await backtest_repository.save(
            db,
            backtest_code=backtest_code,
            mode=mode,
            params_hash=params_hash,
            user_id=user_id,
            strategy_id=1,
            symbol="BTCUSD",
            title=title,
            params_json=json.dumps(params, sort_keys=True, default=str),
            result_json=encoded,
            runs_gz=runs_gz,
            return_pct=return_pct,
            drawdown_pct=drawdown_pct,
            net_pnl_usd=net_pnl_usd,
            trades_count=trades_count,
        )


@worker.task(bind=True, track_started=True)
def backtest_straddle(self, options):
    async def process():
        request = StraddleBacktestRequest.model_validate(options)
        async with sessions.begin() as session:
            return await run_straddle(
                session, request,
                progress=lambda message: self.update_state(state="STARTED", meta={"progress": message}),
            )

    return asyncio.run(process())


@worker.task(bind=True, track_started=True)
def backtest_straddle_summary(
    self,
    options,
    *,
    backtest_code: str | None = None,
    params_hash: str | None = None,
    user_id: int | None = None,
):
    request = StraddleSummaryRequest.model_validate(options)
    rules = build_straddle_rules(request)
    windows = timed_windows(request.start_date, request.end_date, rules, request.weekdays)

    def report_progress(message):
        self.update_state(state="STARTED", meta={"progress": message})

    excluded, note = straddle_session_coverage(windows, progress=report_progress)
    result = asyncio.run(
        summarize_inr(
            request.start_date,
            request.end_date,
            request.entry_time,
            rules,
            request.lot_size,
            weekdays=request.weekdays,
            initial_capital_usd=request.initial_capital_usd,
            excluded_dates=excluded,
            rebalance_on_imbalance=request.rebalance_on_imbalance,
            fee_bps=request.fee_bps,
            slippage_points=request.slippage_points,
            progress=report_progress,
        )
    )
    if excluded and note:
        result["coverage_note"] = note
    if backtest_code:
        result["backtest_id"] = backtest_code
    if backtest_code and params_hash:
        pnl_inr = float(result.get("net_pnl_inr") or result.get("gross_pnl_inr") or 0.0)
        dd_inr = float(result.get("net_drawdown_inr") or result.get("max_drawdown_inr") or 0.0)
        cap_usd = float(request.initial_capital_usd) or 1.0
        net_usd = round(pnl_inr / float(INR_PER_USD), 2)
        dd_usd = round(dd_inr / float(INR_PER_USD), 2)
        ret_pct = float(result.get("capital_return_pct") or round((net_usd / cap_usd) * 100, 2))
        dd_pct = round((dd_usd / cap_usd) * 100, 2)
        asyncio.run(
            _persist_backtest_record(
                backtest_code=backtest_code,
                mode="manual",
                params_hash=params_hash,
                user_id=user_id,
                params=request.model_dump(mode="json"),
                result=result,
                return_pct=ret_pct,
                drawdown_pct=dd_pct,
                net_pnl_usd=net_usd,
                trades_count=int(result.get("traded_sessions") or 0),
            )
        )
        if settings.low_memory_mode:
            return {"saved_code": backtest_code}
    return result


@worker.task(bind=True, track_started=True)
def backtest_gold_options(self, options, user_id):
    from app.services.gold_options_runs import GoldOptionsStraddleRequest, run_options

    async def process():
        account = SimpleNamespace(id=user_id) if user_id is not None else None
        async with sessions.begin() as db:
            result = await run_options(
                db, account, GoldOptionsStraddleRequest.model_validate(options),
                progress=lambda message: self.update_state(state="STARTED", meta={"progress": message}),
            )
        return {"saved_code": result["backtest_id"]} if result.get("backtest_id") else result

    return asyncio.run(process())


@worker.task(bind=True, track_started=True)
def backtest_straddle_sweep(self, options):
    request = StraddleSweepRequest.model_validate(options)
    export_dir = settings.backtest_export_dir if settings.low_memory_mode else None
    if export_dir:
        expire_exports(worker.conf.result_expires)
    with TemporaryDirectory(dir=export_dir) as directory:
        output = Path(directory) / "results.csv.gz"
        arguments = request.model_dump(
            exclude={
                "start_date", "end_date", "stop_loss", "take_profit",
                "stop_loss_points", "take_profit_points", "max_exit_usd",
            }
        )
        result = asyncio.run(
            run_sweep(
                None,
                request.start_date,
                request.end_date,
                output,
                stop_loss=(
                    request.stop_loss.to_premium_threshold(request.lot_size)
                    if request.stop_loss else request.stop_loss_points
                ),
                take_profit=(
                    request.take_profit.to_premium_threshold(request.lot_size)
                    if request.take_profit else request.take_profit_points
                ),
                max_exit_usd=request.max_exit_usd if request.stop_loss is None else None,
                progress=lambda message: self.update_state(
                    state="STARTED", meta={"progress": message}
                ),
                **arguments,
            )
        )
        if export_dir:
            output.replace(export_path(UUID(self.request.id)))
            return result
        with Redis.from_url(settings.redis_url) as redis:
            redis.setex(
                f"straddle-sweep:{self.request.id}",
                worker.conf.result_expires,
                output.read_bytes(),
            )
    return result


@worker.task(bind=True, track_started=True)
def backtest_gold_perpetual(self, options, owner):
    from app.services.gold_perpetual_runs import (
        GoldBacktestRequest,
        _write_json,
        run_perpetual,
    )

    expire_exports(worker.conf.result_expires)
    try:
        result = run_perpetual(
            owner, GoldBacktestRequest.model_validate(options),
            progress=lambda message: self.update_state(state="STARTED", meta={"progress": message}),
        )
    except HTTPException as exc:
        raise InsufficientHistory(str(exc.detail)) from exc
    # FileResponse can send even a large trade list without expanding it in the API.
    path = export_path(UUID(self.request.id), json_result=True)
    _write_json(path, {"status": "SUCCESS", "result": result, "backtest_id": result["backtest_id"]})
    return {"file_result": True}


@worker.task(bind=True, track_started=True)
def refresh_gold_archive(self, symbol):
    import fcntl

    from app.gold import data
    from app.gold.instruments import fetch_spec, load_spec

    root = data.root()
    root.mkdir(parents=True, exist_ok=True)
    with (root / ".refresh.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise InsufficientHistory("Gold archive refresh is already running.") from exc
        spec = load_spec(symbol) or fetch_spec(symbol)
        plans = [data.make_plan(kind, symbol, spec.spot_index, int(spec.launch_time.timestamp()) - 21600)
                 for kind in ("trade", "mark", "funding", "index")]
        total = sum(plan.requests for plan in plans)
        completed = 0
        for plan in plans:
            def report(count, _, offset=completed):
                self.update_state(state="STARTED", meta={"progress": {"processed": offset + count, "total": total, "unit": "API pages"}})
            result = data.run_plan(plan, progress=report)
            if result["pages_fetched"] != plan.requests:
                raise InsufficientHistory("Some Delta candle requests failed. Retry to fill the remaining archive gaps.")
            completed += plan.requests
        snap = data.create_snapshot(symbol, spec.spot_index)
        return {"snapshot_id": snap["id"]}
