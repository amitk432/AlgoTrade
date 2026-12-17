import os
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from heapq import merge
from itertools import groupby
from pathlib import Path
from statistics import median

import duckdb

from app.core.analytics import duckdb_config
from app.core.exceptions import InsufficientHistory
from app.strategies.btc_atm_straddle import EXPIRY as DELTA_EXPIRY
from app.strategies.btc_atm_straddle import IST

ROOT = Path("options-data")
FRESHNESS = timedelta(minutes=15)
DERIBIT_FRESHNESS = timedelta(minutes=60)
DERIBIT_HOLD_FRESHNESS = timedelta(hours=6)
DERIBIT_DAILY_START = date(2020, 2, 4)
DERIBIT_CUTOFF_EXPIRY = date(2023, 12, 29)
DERIBIT_EXPIRY = time(13, 30)  # 08:00 UTC verified against deribit.duckdb


def expiry_clock_for(expiry_day: date, *, has_deribit_archive: bool = True) -> time:
    if has_deribit_archive and expiry_day < DERIBIT_CUTOFF_EXPIRY:
        return DERIBIT_EXPIRY
    return DELTA_EXPIRY


def session_schedule(day: date, entry_clock: time, rules, *, has_deribit_archive: bool = False):
    """Return (expiry_day, expiry_dt_ist, exit_at_epoch) respecting each venue's real expiry."""
    venue_clock = expiry_clock_for(day, has_deribit_archive=has_deribit_archive)
    expiry_day = day + timedelta(days=entry_clock >= venue_clock)
    expiry_clock = expiry_clock_for(expiry_day, has_deribit_archive=has_deribit_archive)
    expiry_dt = datetime.combine(expiry_day, expiry_clock, IST)
    entry_dt = datetime.combine(day, entry_clock, IST)
    if rules.exit_time:
        exit_dt = min(rules.exit_on(day), expiry_dt)
        if exit_dt <= entry_dt:
            exit_dt = expiry_dt
    else:
        exit_dt = expiry_dt
    return expiry_day, expiry_dt, int(exit_dt.timestamp())


def archive_directory(root=None):
    directory = ROOT if root is None else Path(root)
    if root is None and not directory.exists():
        directory = Path(__file__).resolve().parents[3] / ROOT
    return directory


def cache_directory(root=None):
    configured = os.getenv("OPTIONS_CACHE_DIR") if root is None else None
    return Path(configured) if configured else archive_directory(root) / "refreshed"


def local_archives_present(root=None) -> bool:
    base = archive_directory(root)
    refreshed = cache_directory(root) / "trades.duckdb"
    return (
        refreshed.is_file()
        or (base / "btc_archive.duckdb").is_file()
        or (base / "trades.duckdb").is_file()
        or (base / "deribit_daily_usd.duckdb").is_file()
    )


def _connect_supabase_memory() -> duckdb.DuckDBPyConnection:
    import asyncio

    import asyncpg

    from app.core.config import normalize_async_db_url, settings

    sa_url, _ = normalize_async_db_url(settings.direct_url or settings.database_url)
    if not sa_url.startswith("postgresql+asyncpg://"):
        raise InsufficientHistory("Local option archives unavailable and no PostgreSQL archive configured.")
    pg_url = sa_url.replace("postgresql+asyncpg://", "postgresql://")

    async def _fetch():
        conn = await asyncpg.connect(pg_url, ssl="require" if "supabase" in pg_url else None)
        try:
            return await conn.fetch(
                "SELECT expiry, symbol, side, strike, candle_type, time_utc, open, close, spot_close "
                "FROM live_option_candles_1m ORDER BY time_utc"
            )
        finally:
            await conn.close()

    rows = asyncio.run(_fetch())
    if not rows:
        raise InsufficientHistory("No live option bars stored in Supabase live_option_candles_1m yet.")
    db = duckdb.connect(":memory:", config=duckdb_config(threads=2))
    db.execute(
        "CREATE TABLE ticks (expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, price DECIMAL(18,8), size DECIMAL(18,8), buyer_role VARCHAR, sequence BIGINT, source_file VARCHAR)"
    )
    db.execute(
        "CREATE TABLE source_files AS SELECT 'supabase'::VARCHAR AS source_file, 0::BIGINT AS rows, NULL::TIMESTAMP AS first_trade, NULL::TIMESTAMP AS last_trade WHERE FALSE"
    )
    db.execute("ATTACH ':memory:' AS candles")
    db.execute("CREATE TABLE candles.index_1m (time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE)")
    db.execute(
        "CREATE TABLE candles.candles_1m (expiry DATE, symbol VARCHAR, side VARCHAR, strike DOUBLE, candle_type VARCHAR, time_utc TIMESTAMP, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE)"
    )
    spot_seen: set = set()
    candle_batch = []
    spot_batch = []
    for expiry, symbol, side, strike, ctype, time_utc, op, cl, spot in rows:
        candle_batch.append((expiry, symbol, side, float(strike), ctype, time_utc, float(op), float(op), float(cl), float(cl), 0.0))
        if spot is not None and time_utc not in spot_seen:
            spot_seen.add(time_utc)
            spot_batch.append((time_utc, float(spot), float(spot), float(spot), float(spot)))
    db.executemany("INSERT INTO candles.candles_1m VALUES (?,?,?,?,?,?,?,?,?,?,?)", candle_batch)
    if spot_batch:
        db.executemany("INSERT INTO candles.index_1m VALUES (?,?,?,?,?)", spot_batch)
    return db


def connect(root=None):
    from app.core.config import settings

    if root is None and settings.backtest_data_source == "supabase":
        return _connect_supabase_memory()
    base = archive_directory(root)
    refreshed = cache_directory(root) / "trades.duckdb"
    unified = base / "btc_archive.duckdb"
    if not refreshed.is_file() and unified.is_file():
        return duckdb.connect(str(unified), read_only=True, config=duckdb_config(threads=2))
    path = refreshed if refreshed.is_file() else base / "trades.duckdb"
    candles = base / "delta_candles_1m.duckdb"
    deribit = base / "deribit_daily_usd.duckdb"
    if not path.is_file() and not deribit.is_file():
        if root is None and settings.backtest_data_source == "auto":
            return _connect_supabase_memory()
        raise InsufficientHistory(
            "Import the Options CSV files before running a backtest."
        )
    primary = path if path.is_file() else deribit
    db = duckdb.connect(str(primary), read_only=True, config=duckdb_config(threads=2))
    if candles.is_file() and not has_candles(db):
        escaped = str(candles).replace("'", "''")
        db.execute(f"ATTACH IF NOT EXISTS '{escaped}' AS candles (READ_ONLY)")
    if path.is_file() and deribit.is_file() and not has_deribit(db):
        escaped = str(deribit).replace("'", "''")
        db.execute(f"ATTACH IF NOT EXISTS '{escaped}' AS deribit (READ_ONLY)")
    return db


def candles_table(db, table_name="candles_1m"):
    if has_table(db, table_name):
        return table_name
    if any(
        row[0] == "candles"
        for row in db.execute("SELECT database_name FROM duckdb_databases()").fetchall()
    ):
        return f"candles.{table_name}"
    return None


def has_candles(db):
    return candles_table(db, "candles_1m") is not None


def has_deribit(db):
    return any(
        row[0] == "deribit"
        for row in db.execute("SELECT database_name FROM duckdb_databases()").fetchall()
    )


def has_legacy_archive(db):
    if has_deribit(db):
        return True
    if has_table(db, "contracts"):
        return (
            db.execute(
                "SELECT 1 FROM contracts WHERE expiry < ? LIMIT 1",
                [DERIBIT_CUTOFF_EXPIRY],
            ).fetchone()
            is not None
        )
    return False


def has_deribit_file(root=None):
    base = archive_directory(root)
    return (base / "btc_archive.duckdb").is_file() or (base / "deribit_daily_usd.duckdb").is_file()


def use_deribit(db, expiry: date) -> bool:
    return has_deribit(db) and expiry < DERIBIT_CUTOFF_EXPIRY


def is_legacy_session(db, expiry: date) -> bool:
    return expiry < DERIBIT_CUTOFF_EXPIRY and has_legacy_archive(db)


def has_table(db, table_name):
    return (
        db.execute(
            "SELECT 1 FROM information_schema.tables "
            "WHERE table_catalog = current_database() AND table_schema = 'main' AND table_name = ?",
            [table_name],
        ).fetchone()
        is not None
    )


def utc_time(seconds):
    return datetime.fromtimestamp(seconds, UTC).replace(tzinfo=None)


def paired_prices(latest, at, *, freshness=FRESHNESS):
    """Pair recent call and put trades and estimate the underlying via put-call parity."""
    strikes = {}
    oldest = at - freshness
    for symbol, (stamp, price) in latest.items():
        if stamp >= oldest:
            side, _, strike, _ = symbol.split("-")
            strikes.setdefault(Decimal(strike), {})[side] = (symbol, price, stamp)
    return {
        strike: (sides["C"], sides["P"])
        for strike, sides in strikes.items()
        if len(sides) == 2
    }


def select_pair(latest, at):
    pairs = paired_prices(latest, at)
    if not pairs:
        return None
    price = median(strike + call[1] - put[1] for strike, (call, put) in pairs.items())
    if price <= 0:
        return None
    strike = min(pairs, key=lambda strike: (abs(strike - price), strike))
    return price, strike, pairs[strike]


def recent_prices(db, expiry, at):
    is_legacy = is_legacy_session(db, expiry)
    table = "deribit.ticks" if use_deribit(db, expiry) else "ticks"
    fresh = DERIBIT_FRESHNESS if is_legacy else FRESHNESS
    return {
        symbol: (stamp, Decimal(str(price)))
        for symbol, stamp, price in db.execute(
            f"""
            SELECT symbol, max(traded_at), arg_max(price, (traded_at, sequence))
            FROM {table} WHERE expiry = ? AND traded_at BETWEEN ? AND ?
            GROUP BY symbol
            """,
            [expiry, at - fresh, at],
        ).fetchall()
    }


def events(db, expiry, start, end, symbols=None):
    table = "deribit.ticks" if use_deribit(db, expiry) else "ticks"
    conditions = "expiry = ? AND traded_at > ? AND traded_at <= ?"
    args = [expiry, start, end]
    if symbols is not None:
        conditions += " AND symbol IN (?, ?)"
        args.extend(symbols)
    cursor = db.execute(
        f"""SELECT traded_at, symbol, price FROM {table}
            WHERE {conditions} ORDER BY traded_at, sequence""",
        args,
    )
    events = []
    symbols_by_name = {}
    while rows := cursor.fetchmany(4096):
        events.extend(
            (stamp, symbols_by_name.setdefault(symbol, symbol), price if isinstance(price, Decimal) else Decimal(str(price)))
            for stamp, symbol, price in rows
        )
    return events


def coverage(db):
    first, last = db.execute(
        "SELECT min(first_trade), max(last_trade) FROM source_files"
    ).fetchone()
    c_table = candles_table(db, "candles_1m")
    if c_table is not None:
        c_first, c_last = db.execute(
            f"SELECT min(time_utc), max(time_utc) + INTERVAL '1 minute' FROM {c_table}"
        ).fetchone()
        if c_first is not None and (first is None or c_first < first):
            first = c_first
        if c_last is not None and (last is None or c_last > last):
            last = c_last
    is_unified = has_table(db, "candles_1m") and has_table(db, "index_1m")
    contracts_tbl = "deribit.contracts" if has_deribit(db) else ("contracts" if is_unified and has_table(db, "contracts") else None)
    if contracts_tbl is not None:
        min_exp, d_last = db.execute(
            f"SELECT min(expiry), max(last_trade) FROM {contracts_tbl}"
        ).fetchone()
        if min_exp is not None:
            # Start coverage strictly from first daily-expiry session (no pre-2020 weekly-only dates)
            daily_floor = datetime.combine(min_exp, time(0, 0))
            if first is None or (has_deribit(db) and daily_floor < first) or (is_unified and first < daily_floor):
                first = daily_floor
        if d_last is not None and (last is None or d_last > last):
            last = d_last
    return first, last


def spot_at(db, at):
    idx_table = candles_table(db, "index_1m")
    if idx_table is not None:
        row = db.execute(
            f"""
            SELECT close FROM {idx_table}
            WHERE time_utc <= ? AND time_utc >= ?
            ORDER BY time_utc DESC LIMIT 1
            """,
            [at, at - timedelta(minutes=5)],
        ).fetchone()
        if row and row[0] is not None:
            return Decimal(str(row[0]))
        if idx_table == "index_1m":
            row = db.execute(
                """
                SELECT close FROM index_1m
                WHERE time_utc <= ? AND time_utc >= ?
                ORDER BY time_utc DESC LIMIT 1
                """,
                [at, at - timedelta(minutes=15)],
            ).fetchone()
            if row and row[0] is not None:
                return Decimal(str(row[0]))
    if has_deribit(db):
        row = db.execute(
            """
            SELECT close FROM deribit.index_1m
            WHERE time_utc <= ? AND time_utc >= ?
            ORDER BY time_utc DESC LIMIT 1
            """,
            [at, at - timedelta(minutes=15)],
        ).fetchone()
        if row and row[0] is not None:
            return Decimal(str(row[0]))
    return None


def spot_series(db, start, end, *, prefer_deribit: bool = False):
    """Return sorted (utc_timestamps, prices) index points covering [start, end]."""
    idx_table = candles_table(db, "index_1m")
    table = None
    if prefer_deribit and has_deribit(db):
        table = "deribit.index_1m"
    elif idx_table is not None:
        table = idx_table
    elif has_deribit(db):
        table = "deribit.index_1m"
    if table is None:
        return [], []
    rows = db.execute(
        f"""
        SELECT time_utc, close FROM {table}
        WHERE time_utc >= ? AND time_utc <= ? AND close IS NOT NULL
        ORDER BY time_utc ASC
        """,
        [start - timedelta(minutes=15), end],
    ).fetchall()
    if not rows and table == "candles.index_1m" and has_deribit(db):
        rows = db.execute(
            """
            SELECT time_utc, close FROM deribit.index_1m
            WHERE time_utc >= ? AND time_utc <= ? AND close IS NOT NULL
            ORDER BY time_utc ASC
            """,
            [start - timedelta(minutes=15), end],
        ).fetchall()
    times = [row[0].replace(tzinfo=UTC).timestamp() for row in rows]
    prices = [Decimal(str(row[1])) for row in rows]
    return times, prices


def covered_tick_buckets(db, start, end):
    if has_table(db, "archive_buckets"):
        query = "SELECT bucket FROM archive_buckets WHERE bucket >= ? AND bucket <= ?"
    else:
        query = "SELECT DISTINCT time_bucket(INTERVAL '15 minutes', traded_at) FROM ticks WHERE traded_at >= ? AND traded_at <= ?"
    first = start.replace(minute=start.minute // 15 * 15, second=0, microsecond=0)
    buckets = {row[0] for row in db.execute(query, [first, end]).fetchall()}
    if has_deribit(db):
        buckets.update(
            row[0]
            for row in db.execute(
                "SELECT bucket FROM deribit.archive_buckets WHERE bucket >= ? AND bucket <= ?",
                [first, end],
            ).fetchall()
        )
    return buckets


def recent_candle_prices(db, expiry, at):
    c_table = candles_table(db, "candles_1m")
    if c_table is None:
        return {}
    rows = db.execute(
        f"""
        SELECT symbol, candle_type,
               CASE WHEN time_utc = ? THEN time_utc ELSE time_utc + INTERVAL '1 minute' END AS obs_at,
               CASE WHEN time_utc = ? THEN open ELSE close END AS px
        FROM {c_table}
        WHERE expiry = ?
          AND time_utc >= ? AND time_utc <= ?
        ORDER BY obs_at DESC, CASE WHEN candle_type = 'trade' THEN 0 ELSE 1 END
        """,
        [at, at, expiry, at - FRESHNESS - timedelta(minutes=1), at],
    ).fetchall()
    oldest = at - FRESHNESS
    picked = {}
    for symbol, ctype, obs_at, px in rows:
        if obs_at < oldest or obs_at > at or px is None or px <= 0:
            continue
        prev = picked.get(symbol)
        # Prefer actual trade candles over mark fallback at the same/recent timestamp
        if prev is None or (prev[2] == "mark" and ctype == "trade" and obs_at >= prev[0] - timedelta(minutes=2)):
            picked[symbol] = (obs_at, Decimal(str(px)), ctype)
    return picked


def select_pair_with_context(db, expiry, at, latest_ticks=None):
    from app.strategies.btc_atm_straddle import atm_strike

    is_legacy = is_legacy_session(db, expiry)
    tick_map = latest_ticks if latest_ticks is not None else recent_prices(db, expiry, at)
    oldest = at - (DERIBIT_FRESHNESS if is_legacy else FRESHNESS)
    combined = {}
    sources = {}
    tick_label = "deribit_ticks" if is_legacy else "ticks"
    for symbol, (stamp, price) in tick_map.items():
        if stamp >= oldest and price > 0:
            combined[symbol] = (stamp, price)
            sources[symbol] = tick_label
    if not is_legacy and has_candles(db):
        candle_map = recent_candle_prices(db, expiry, at)
        for symbol, (obs_at, price, ctype) in candle_map.items():
            if symbol not in combined:
                combined[symbol] = (obs_at, price)
                sources[symbol] = f"candle_{ctype}"
    pairs = paired_prices(combined, at, freshness=(DERIBIT_FRESHNESS if is_legacy else FRESHNESS))
    if not pairs:
        return None
    index_spot = spot_at(db, at)
    if index_spot is not None and index_spot > 0:
        spot = index_spot
        spot_source = "deribit_index" if is_legacy else "index_1m"
    else:
        spot = median(strike + call[1] - put[1] for strike, (call, put) in pairs.items())
        spot_source = "parity"
    if spot <= 0:
        return None
    strike = atm_strike(list(pairs), spot)
    if strike is None:
        return None
    opening = pairs[strike]
    call_src = sources[opening[0][0]]
    put_src = sources[opening[1][0]]
    if call_src == "deribit_ticks" and put_src == "deribit_ticks":
        entry_source = "deribit_ticks"
    elif call_src == "ticks" and put_src == "ticks":
        entry_source = "ticks"
    elif call_src == "ticks" or put_src == "ticks":
        entry_source = "hybrid"
    else:
        entry_source = "candles_1m"
    return spot, strike, opening, entry_source, spot_source


def candle_events(db, expiry, start, end, symbols=None):
    c_table = candles_table(db, "candles_1m")
    if c_table is None:
        return []
    cond = "expiry = ? AND (time_utc + INTERVAL '1 minute') > ? AND (time_utc + INTERVAL '1 minute') <= ?"
    args = [expiry, start, end]
    if symbols is not None:
        cond += " AND symbol IN (?, ?)"
        args.extend(symbols)
    rows = db.execute(
        f"""
        SELECT time_utc + INTERVAL '1 minute' AS quote_at,
               symbol, candle_type, close
        FROM {c_table}
        WHERE {cond}
        ORDER BY quote_at, CASE WHEN candle_type = 'trade' THEN 0 ELSE 1 END
        """,
        args,
    ).fetchall()
    best = {}
    for quote_at, symbol, ctype, close in rows:
        if close is None or close <= 0:
            continue
        key = (quote_at, symbol)
        if key not in best:
            best[key] = (quote_at, symbol, Decimal(str(close)), ctype)
    return sorted(best.values(), key=lambda r: (r[0], r[1]))


def paired_quotes_hybrid(opening, trades, candles=(), scheduled=(), covered_buckets=None):
    """Yield (stamp, call_price, put_price, used_candle) using real ticks first and 1m bars across gaps."""
    call, put = (symbol for symbol, _, _ in opening)
    latest = {symbol: (stamp, price) for symbol, price, stamp in opening}
    latest_candle = {}

    candle_stream = (
        (stamp, "candle", symbol, price)
        for stamp, symbol, price, _ in candles
    )
    tick_stream = ((stamp, "tick", symbol, price) for stamp, symbol, price in trades)
    sched_stream = ((stamp, "sched", None, None) for stamp in scheduled)
    timeline = merge(tick_stream, candle_stream, sched_stream, key=lambda row: row[0])

    def has_fresh(stamp):
        left, right = latest[call], latest[put]
        return min(left[0], right[0]) >= stamp - FRESHNESS

    for stamp, simultaneous in groupby(timeline, key=lambda row: row[0]):
        had_tick = False
        had_sched = False
        candles_here = {}
        for _, kind, symbol, price in simultaneous:
            if kind == "tick" and symbol is not None:
                latest[symbol] = (stamp, price)
                had_tick = True
            elif kind == "candle" and symbol is not None:
                latest_candle[symbol] = (stamp, price)
                candles_here[symbol] = price
            elif kind == "sched":
                had_sched = True

        bucket = stamp.replace(minute=stamp.minute // 15 * 15, second=0, microsecond=0)
        bucket_covered = covered_buckets is None or bucket in covered_buckets
        used_candle_here = False
        for leg in (call, put):
            if leg not in candles_here:
                continue
            gap = stamp - latest[leg][0]
            if not bucket_covered or gap >= timedelta(minutes=2) or (had_sched and not has_fresh(stamp)):
                latest[leg] = (stamp, candles_here[leg])
                used_candle_here = True

        # At scheduled boundary, bridge any leg that crossed FRESHNESS if a recent 1m bar exists
        if had_sched and not has_fresh(stamp):
            for leg in (call, put):
                if latest[leg][0] < stamp - FRESHNESS and leg in latest_candle:
                    c_stamp, c_price = latest_candle[leg]
                    if c_stamp >= stamp - FRESHNESS:
                        latest[leg] = (c_stamp, c_price)
                        used_candle_here = True

        if (had_tick or used_candle_here or had_sched) and has_fresh(stamp):
            left, right = latest[call], latest[put]
            yield stamp, left[1], right[1], used_candle_here


def closed_utc_cutoff():
    return datetime.now(UTC).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)


def replay_end(db, *, cutoff=None):
    latest = coverage(db)[1]
    if cutoff is None:
        cutoff = closed_utc_cutoff() - timedelta(microseconds=1)
    return min(latest, cutoff) if latest is not None else None


def paired_quotes(opening, trades, scheduled=(), *, freshness=FRESHNESS, expiry_settlement=None):
    call, put = (symbol for symbol, _, _ in opening)
    latest = {symbol: (stamp, price) for symbol, price, stamp in opening}

    def at(stamp):
        if expiry_settlement is not None and stamp == expiry_settlement[0]:
            return stamp, expiry_settlement[1], expiry_settlement[2]
        left, right = latest[call], latest[put]
        if min(left[0], right[0]) >= stamp - freshness:
            return stamp, left[1], right[1]

    timeline = merge(
        trades, ((stamp, None, None) for stamp in scheduled), key=lambda row: row[0]
    )
    for stamp, simultaneous in groupby(timeline, key=lambda row: row[0]):
        for _, symbol, price in simultaneous:
            if symbol is not None:
                latest[symbol] = (stamp, price)
        if quote := at(stamp):
            yield quote


def hourly_bars(db, symbol, start, end):
    contract = db.execute(
        "SELECT expiry FROM contracts WHERE symbol = ?", [symbol]
    ).fetchone()
    if contract is None:
        raise InsufficientHistory(
            "The Options files contain BTC option contracts. Enter a contract symbol from the archive."
        )
    return [
        {
            "time": int(stamp.replace(tzinfo=UTC).timestamp()),
            "open": float(opening),
            "close": float(close),
        }
        for stamp, opening, close in db.execute(
            """
            SELECT date_trunc('hour', traded_at), arg_min(price, (traded_at, sequence)),
                   arg_max(price, (traded_at, sequence))
            FROM ticks WHERE expiry = ? AND symbol = ? AND traded_at BETWEEN ? AND ?
            GROUP BY 1 ORDER BY 1
            """,
            [contract[0], symbol, utc_time(start), utc_time(end)],
        ).fetchall()
    ]
