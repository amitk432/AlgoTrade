"""Bounded historical replay using observed Delta candle prices."""
import asyncio
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace

from app.delta_neutral.engine import IST, bs_greeks, resolve_expiry
from app.delta_neutral.service import replay, summarize_sessions
from app.integrations.delta_exchange.client import public_history_candles
from app.services import option_ticks


def _build_ticker(symbol: str, spot: float, price: float, t_years: float) -> dict:
    parts = symbol.split("-")
    greeks = None
    if len(parts) == 4 and parts[0] in ("C", "P"):
        try:
            strike = float(parts[2])
            greeks = bs_greeks(spot, strike, t_years, price, parts[0])
        except ValueError:
            greeks = None
    ticker = {
        "symbol": symbol,
        "spot_price": spot,
        "contract_value": .001,
        "quotes": {"best_bid": price, "best_ask": price},
    }
    if greeks is not None:
        ticker["greeks"] = greeks
    return ticker


def btc_archive_session(day, entry, expiry_mode: str = "daily"):
    """Sample completed observed one-minute candles from the existing BTC archive."""
    start = datetime.combine(day, entry, IST).astimezone(UTC)
    expiry = resolve_expiry("BTC", start, expiry_mode)
    try:
        db = option_ticks.connect()
    except (option_ticks.InsufficientHistory, OSError):
        return []
    try:
        table = option_ticks.candles_table(db)
        if table is None:
            return []
        times, prices = option_ticks.spot_series(db, start, expiry)
        spots = {int(t)+60: float(price) for t, price in zip(times, prices)}
        rows = db.execute(f"""
            SELECT time_utc, symbol, close, candle_type FROM {table}
            WHERE expiry = ? AND time_utc >= ? AND time_utc < ?
              AND close > 0 AND minute(time_utc + INTERVAL '1 minute') % 5 = 0
            ORDER BY time_utc, CASE WHEN candle_type = 'trade' THEN 1 ELSE 0 END
        """, [expiry.date(), start-timedelta(minutes=1), expiry]).fetchall()
        grouped = {}
        expiry_ts = expiry.timestamp()
        for stamp, symbol, price, kind in rows:
            at = int(stamp.replace(tzinfo=UTC).timestamp())+60
            if at in spots:
                t_years = max(expiry_ts - at, 60.0) / 31_536_000.0
                grouped.setdefault(at, {})[symbol] = _build_ticker(symbol, spots[at], float(price), t_years)
        return [SimpleNamespace(at=datetime.fromtimestamp(stamp, UTC), tickers=list(quotes.values()),
                                settlement_spot=None, exit_buffer_minutes=5)
                for stamp, quotes in sorted(grouped.items())]
    finally:
        db.close()


async def historical_session(asset, day, entry, expiry_mode: str = "daily"):
    if asset == "BTC":
        local = await asyncio.to_thread(btc_archive_session, day, entry, expiry_mode)
        if local:
            return local
    start = datetime.combine(day, entry, IST).astimezone(UTC)
    expiry = resolve_expiry(asset, start, expiry_mode)
    # Completed 5-minute candles only. The last observed price is used for both sides
    # because the history endpoint has no historical order book or Greeks.
    start_ts, end_ts = int(start.timestamp()), int(expiry.timestamp())
    index = ".DEXBTUSD" if asset == "BTC" else ".DEXAUTUSD"
    bars = await public_history_candles(index, "5m", start_ts-600, end_ts)
    spots = {int(b["time"])+300: float(b["close"]) for b in bars if float(b.get("close") or 0)>0}
    entry_spots = [t for t in spots if start_ts-300 <= t <= start_ts]
    if not entry_spots:
        return []
    spot = spots[max(entry_spots)]
    strike_step = 500 if asset == "BTC" else 10
    atm = round(spot/strike_step)*strike_step
    tag = expiry.strftime("%d%m%y")
    span = 20 if expiry_mode in ("weekly", "next_weekly") else 12
    symbols = [f"{side}-{asset}-{atm+i*strike_step}-{tag}" for i in range(-span, span+1) for side in ("C","P") if atm+i*strike_step>0]
    sem = asyncio.Semaphore(6)
    async def fetch(symbol):
        async with sem:
            rows = await public_history_candles(f"MARK:{symbol}", "5m", start_ts-600, end_ts)
        return symbol, {int(b["time"])+300: float(b["close"]) for b in rows if float(b.get("close") or 0)>0}
    prices = dict(await asyncio.gather(*(fetch(symbol) for symbol in symbols)))
    snapshots = []
    for stamp in sorted(spots):
        if not start_ts <= stamp <= end_ts:
            continue
        t_years = max(end_ts - stamp, 60.0) / 31_536_000.0
        tickers = [_build_ticker(symbol, spots[stamp], series[stamp], t_years)
                   for symbol, series in prices.items() if stamp in series]
        snapshots.append(SimpleNamespace(at=datetime.fromtimestamp(stamp, UTC), tickers=tickers,
                                         settlement_spot=None, exit_buffer_minutes=5))
    # Do not imply an index candle is the exchange's official settlement price.
    # The last complete pre-expiry candle can only represent a simulated exit.
    return snapshots


async def historical_range(asset, start: date, end: date, entry: time, lots, stop_loss, *,
                           target=0., stop_unit="usd", target_unit="usd",
                           expiry_mode: str = "daily", target_delta: float = 0.25, roll_ratio: float = 3.0,
                           max_delta_diff: float = 0.03,
                           progress=None):
    from app.backtesting.gold_options_straddle import XAUT_OPTIONS_FIRST_EXPIRY_DATE
    sessions, missing = [], []
    seen_expiries = set()
    day = start
    total = (end - start).days + 1
    while day <= end:
        expiry = resolve_expiry(asset, datetime.combine(day, entry, IST), expiry_mode)
        if expiry_mode in ("weekly", "next_weekly") and expiry.date() in seen_expiries:
            if progress:
                progress((day - start).days + 1, total, day.isoformat())
            day += timedelta(days=1)
            continue
        seen_expiries.add(expiry.date())
        if asset == "XAUT" and expiry.date() < XAUT_OPTIONS_FIRST_EXPIRY_DATE:
            missing.append(day.isoformat())
        else:
            rows = await historical_session(asset, day, entry, expiry_mode)
            daily = replay(rows, asset, lots, stop_loss, target=target, stop_unit=stop_unit,
                           target_unit=target_unit, expiry=expiry, expiry_mode=expiry_mode,
                           target_delta=target_delta, roll_ratio=roll_ratio,
                           max_delta_diff=max_delta_diff)
            if not daily["sessions"]:
                missing.append(day.isoformat())
            sessions.extend(daily["sessions"])
        if progress:
            progress((day - start).days + 1, total, day.isoformat())
        day += timedelta(days=1)
    result = summarize_sessions(sessions)
    result.update({
        "expiry_mode": expiry_mode,
        "target_delta": target_delta,
        "max_delta_diff": max_delta_diff,
        "roll_ratio": roll_ratio,
        "source": "BTC local archive or Delta observed mark candles; implied Black-Scholes Greeks Δ/Γ/Θ/ν (no historical bid/ask)",
        "missing_dates": missing,
        "settlement_model": "pre-expiry candle exit; missing final data remains incomplete",
    })
    return result
