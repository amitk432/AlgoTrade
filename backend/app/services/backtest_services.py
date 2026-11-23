from dataclasses import asdict
from datetime import datetime, time

from app.backtesting import btc_straddle
from app.backtesting.data_loader import candles
from app.backtesting.engine import simulate
from app.repositories import backtest_repository, strategy_repository
from app.strategies.btc_atm_straddle import IST, KIND, SPOT_SYMBOL


async def history(session):
    return await backtest_repository.recent(session)


async def run(session, strategy_id, symbol, start, end):
    strategy = await strategy_repository.get(session, strategy_id)
    if strategy is None:
        raise ValueError("Unknown strategy")
    if strategy.kind == KIND:
        if symbol.upper() not in {"BTC", "BTCUSD", SPOT_SYMBOL}:
            raise ValueError("The ATM straddle supports BTC only")
        report = await btc_straddle.simulate(start, end)
        performance, drawdown = report.return_pct, report.drawdown_pct
    else:
        bars = await candles(symbol, start, end)
        performance, drawdown = simulate(bars, strategy.kind)
    result = await backtest_repository.save(
        session,
        strategy_id=strategy_id,
        symbol=symbol,
        return_pct=performance,
        drawdown_pct=drawdown,
    )
    return result.id


async def run_straddle(session, request):
    start = int(datetime.combine(request.start_date, time.min, IST).timestamp())
    end = int(request.exit_on(request.end_date).timestamp())
    report = await btc_straddle.simulate(start, end, request)
    strategy = await strategy_repository.built_in(
        session, kind=KIND, name="BTC ATM Short Straddle"
    )
    row = await backtest_repository.save(
        session,
        strategy_id=strategy.id,
        symbol="BTCUSD",
        return_pct=report.return_pct,
        drawdown_pct=report.drawdown_pct,
    )
    return {"report_id": row.id, **asdict(report)}
