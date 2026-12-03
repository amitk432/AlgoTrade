import asyncio
import json
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic

from redis import Redis

from app.backtesting.automation import EXPORT_ROOT, clock_grid_for, run_batch
from app.backtesting.btc_straddle import INR_PER_USD, summarize_inr
from app.core.config import settings
from app.db.database import sessions
from app.repositories import backtest_repository
from app.schemas.backtest_schemas import (
    StraddleAutomationRequest,
    StraddleBacktestRequest,
    StraddleSummaryRequest,
    StraddleSweepRequest,
)
from app.services.automation_exports import create_export
from app.services.backtest_services import run_straddle
from app.services.tick_preflight import (
    grid_windows,
    straddle_session_coverage,
    timed_windows,
)
from app.strategies.btc_atm_straddle import StraddleRules, exit_limit_points
from app.workers.worker import worker
from scripts.sweep_straddle import run as run_sweep

MAX_DB_RUNS_GZ_BYTES = 4_000_000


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
    async with sessions.begin() as db:
        existing = await backtest_repository.by_code(db, backtest_code)
        title = backtest_repository.build_title(mode, params)
        if existing is not None:
            existing.result_json = json.dumps(result)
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
            result_json=json.dumps(result),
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
    rules = StraddleRules(
        max_exit_points=(
            exit_limit_points(request.lot_size, request.max_exit_usd)
            if request.stop_loss is None
            else None
        ),
        entry_time=request.entry_time,
        exit_time=request.exit_time,
        stop_loss=(
            request.stop_loss.to_premium_threshold(request.lot_size)
            if request.stop_loss
            else {"unit": "points", "value": request.stop_loss_points}
        ),
        take_profit=(
            request.take_profit.to_premium_threshold(request.lot_size)
            if request.take_profit
            else {"unit": "points", "value": request.take_profit_points}
        ),
        breakeven_enabled=request.breakeven_enabled,
        breakeven_activation_points=(
            exit_limit_points(request.lot_size, request.breakeven_activation_usd)
            if request.breakeven_enabled
            and request.breakeven_activation_unit == "usd"
            and request.breakeven_activation_usd > 0
            else Decimal(0)
        ),
        breakeven_activation_pct_of_tp=(
            request.breakeven_activation_usd
            if request.breakeven_enabled and request.breakeven_activation_unit == "percent"
            else None
        ),
        breakeven_activation_pct_of_sl=(
            request.breakeven_activation_usd
            if request.breakeven_enabled and request.breakeven_activation_unit == "percent_sl"
            else None
        ),
        breakeven_buffer_points=(
            exit_limit_points(request.lot_size, request.breakeven_buffer_usd)
            if request.breakeven_enabled and request.breakeven_buffer_usd > 0
            else Decimal(0)
        ),
        trailing_sl_enabled=request.trailing_sl_enabled,
        trailing_activation_points=(
            exit_limit_points(request.lot_size, request.trailing_activation_usd)
            if request.trailing_sl_enabled
            and request.trailing_activation_unit == "usd"
            and request.trailing_activation_usd > 0
            else Decimal(0)
        ),
        trailing_activation_pct_of_tp=(
            request.trailing_activation_usd
            if request.trailing_sl_enabled and request.trailing_activation_unit == "percent"
            else None
        ),
        trailing_activation_pct_of_sl=(
            request.trailing_activation_usd
            if request.trailing_sl_enabled and request.trailing_activation_unit == "percent_sl"
            else None
        ),
        trailing_offset_points=(
            exit_limit_points(request.lot_size, request.trailing_offset_usd)
            if request.trailing_sl_enabled
            and request.trailing_offset_unit == "usd"
            and request.trailing_offset_usd > 0
            else Decimal(0)
        ),
        trailing_offset_pct_of_peak=(
            request.trailing_offset_usd
            if request.trailing_sl_enabled and request.trailing_offset_unit == "percent"
            else None
        ),
        trailing_offset_pct_of_sl=(
            request.trailing_offset_usd
            if request.trailing_sl_enabled and request.trailing_offset_unit == "percent_sl"
            else None
        ),
        fee_bps=request.fee_bps,
        slippage_points=request.slippage_points,
    )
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
    return result


@worker.task(bind=True, track_started=True)
def backtest_straddle_sweep(self, options):
    request = StraddleSweepRequest.model_validate(options)
    with TemporaryDirectory() as directory:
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
        with Redis.from_url(settings.redis_url) as redis:
            redis.setex(
                f"straddle-sweep:{self.request.id}",
                worker.conf.result_expires,
                output.read_bytes(),
            )
    return result


def progress_reporter(task):
    next_update = 0

    def report(progress):
        nonlocal next_update
        now = monotonic()
        if now >= next_update:
            task.update_state(state="STARTED", meta={"progress": progress})
            next_update = now + 0.5

    return report


@worker.task(bind=True, track_started=True)
def backtest_straddle_automation(
    self,
    options,
    *,
    backtest_code: str | None = None,
    params_hash: str | None = None,
    user_id: int | None = None,
):
    request = StraddleAutomationRequest.model_validate(options)
    EXPORT_ROOT.mkdir(exist_ok=True)
    batch_key = backtest_code or self.request.id
    destination = EXPORT_ROOT / batch_key
    if (report := destination / "result.json").is_file():
        return json.loads(report.read_text())
    progress = progress_reporter(self)
    entries, exits = clock_grid_for(request)
    periods = request.resolved_periods
    all_windows = [
        win
        for period in periods
        for win in grid_windows(period.start_date, period.end_date, entries, exits, set().union(*request.weekday_groups))
    ]
    straddle_session_coverage(
        all_windows,
        progress=lambda phase: self.update_state(state="STARTED", meta={"progress": {"phase": phase}}),
    )
    with TemporaryDirectory(dir=EXPORT_ROOT) as directory:
        staged = Path(directory) / "batch"
        staged.mkdir()
        result = run_batch(request, staged, progress)
        if backtest_code:
            result["backtest_id"] = backtest_code
        (staged / "result.json").write_text(json.dumps(result))
        staged.rename(destination)

    if backtest_code and params_hash:
        runs_path = destination / "runs.jsonl.gz"
        runs_bytes = runs_path.read_bytes() if runs_path.is_file() else None
        if runs_bytes and len(runs_bytes) > MAX_DB_RUNS_GZ_BYTES:
            runs_bytes = None
        top_row = (result.get("top") or [None])[0]
        cap_usd = float(request.initial_capital_usd) or 1.0
        best_net = float(top_row["net_usd"] if top_row and top_row.get("net_usd") is not None else (top_row.get("gross_usd") if top_row else 0.0) or 0.0)
        best_dd = float((top_row.get("drawdown_usd") if top_row else 0.0) or 0.0)
        best_ret_pct = round((best_net / cap_usd) * 100, 2)
        best_dd_pct = round((best_dd / cap_usd) * 100, 2)
        asyncio.run(
            _persist_backtest_record(
                backtest_code=backtest_code,
                mode="automation",
                params_hash=params_hash,
                user_id=user_id,
                params=request.model_dump(mode="json"),
                result=result,
                return_pct=best_ret_pct,
                drawdown_pct=best_dd_pct,
                net_pnl_usd=round(best_net, 2),
                trades_count=int(result.get("combinations") or 0),
                runs_gz=runs_bytes,
            )
        )
    return result


@worker.task(bind=True, track_started=True)
def export_straddle_automation(self, batch_id, kind, run_id):
    report = progress_reporter(self)
    report({"phase": "Preparing export"})
    create_export(batch_id, kind, run_id, report)
    return {"ready": True}
