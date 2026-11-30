"""Option Buying backtest service (cheap premium -> 20x+ breakout scanner)."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta

from app.schemas.backtest_schemas import OptionBuyingRequest
from app.services import option_ticks
from app.services.finance_math import mark_pnl
from app.strategies.btc_atm_straddle import IST


def _to_ist_iso(dt_utc: datetime | None) -> str | None:
    if dt_utc is None:
        return None
    if dt_utc.tzinfo is None:
        dt_utc = dt_utc.replace(tzinfo=UTC)
    return dt_utc.astimezone(IST).strftime("%Y-%m-%d %H:%M:%S")


def _parse_clock(hhmm: str) -> time:
    hh, mm = map(int, hhmm.split(":"))
    return time(hh, mm)


def _symbol_option_side(symbol: str) -> str:
    if symbol.startswith("C-") or symbol.endswith("-C"):
        return "call"
    if symbol.startswith("P-") or symbol.endswith("-P"):
        return "put"
    return "unknown"


def run_option_buying_backtest(req: OptionBuyingRequest) -> dict:
    """Scan historical option ticks/bars for contracts in [min_premium, max_premium]
    after `after_time` IST and measure whether they reach `min_multiplier`x+.
    """
    entry_clock = _parse_clock(req.after_time)
    allowed_weekdays = set(req.weekdays)

    db = option_ticks.connect()
    try:
        has_deribit = option_ticks.has_deribit(db)
        has_candles = option_ticks.has_candles(db)

        windows: list[tuple[date, date, datetime, datetime]] = []
        cur = req.start_date
        while cur <= req.end_date:
            if cur.weekday() in allowed_weekdays:
                venue_clock = option_ticks.expiry_clock_for(cur, has_deribit_archive=has_deribit)
                expiry_day = cur + timedelta(days=entry_clock >= venue_clock)
                expiry_clock = option_ticks.expiry_clock_for(
                    expiry_day, has_deribit_archive=has_deribit
                )
                entry_utc = datetime.combine(cur, entry_clock, IST).astimezone(UTC).replace(tzinfo=None)
                expiry_utc = datetime.combine(expiry_day, expiry_clock, IST).astimezone(UTC).replace(tzinfo=None)
                windows.append((cur, expiry_day, entry_utc, expiry_utc))
            cur += timedelta(days=1)

        if not windows:
            return {
                "summary": {
                    "days_scanned": 0,
                    "days_with_signals": 0,
                    "total_qualifying_contracts": 0,
                    "target_hits_count": 0,
                    "hit_rate_pct": 0.0,
                    "best_multiple": 0.0,
                    "avg_peak_multiple": 0.0,
                    "total_cost_usd": 0.0,
                    "target_exit_net_pnl_usd": 0.0,
                    "peak_net_pnl_usd": 0.0,
                },
                "trades": [],
            }

        trade_dates = [w[0] for w in windows]
        expiries = [w[1] for w in windows]
        entry_utcs = [w[2] for w in windows]
        expiry_utcs = [w[3] for w in windows]

        side_filter = ""
        if req.option_type == "call":
            side_filter = "AND (symbol LIKE 'C-%' OR symbol LIKE '%-C')"
        elif req.option_type == "put":
            side_filter = "AND (symbol LIKE 'P-%' OR symbol LIKE '%-P')"

        # 1) Query Delta Exchange India ticks (primary)
        delta_rows = db.execute(
            f"""
            WITH win AS (
                SELECT
                    unnest($1::DATE[]) AS trade_date,
                    unnest($2::DATE[]) AS expiry,
                    unnest($3::TIMESTAMP[]) AS entry_utc,
                    unnest($4::TIMESTAMP[]) AS expiry_utc
            ),
            filtered AS (
                SELECT
                    w.trade_date,
                    t.expiry,
                    t.symbol,
                    CAST(t.price AS DOUBLE) AS price,
                    t.traded_at,
                    t.sequence
                FROM trades.ticks t
                JOIN win w
                  ON t.expiry = w.expiry
                 AND t.traded_at >= w.entry_utc
                 AND t.traded_at <= w.expiry_utc
                WHERE 1=1 {side_filter}
            ),
            first_entry AS (
                SELECT
                    trade_date,
                    expiry,
                    symbol,
                    arg_min(price, (traded_at, sequence)) AS entry_price,
                    arg_min(traded_at, (traded_at, sequence)) AS entry_utc,
                    arg_min(sequence, (traded_at, sequence)) AS entry_seq
                FROM filtered
                WHERE price BETWEEN $5 AND $6
                GROUP BY trade_date, expiry, symbol
            ),
            post AS (
                SELECT
                    f.trade_date,
                    f.expiry,
                    f.symbol,
                    f.entry_price,
                    f.entry_utc,
                    max(t.price) AS peak_price,
                    arg_max(t.traded_at, (t.price, t.traded_at)) AS peak_utc,
                    arg_max(t.price, (t.traded_at, t.sequence)) AS exit_price
                FROM first_entry f
                JOIN filtered t
                  ON t.trade_date = f.trade_date
                 AND t.expiry = f.expiry
                 AND t.symbol = f.symbol
                 AND (t.traded_at > f.entry_utc OR (t.traded_at = f.entry_utc AND t.sequence >= f.entry_seq))
                GROUP BY f.trade_date, f.expiry, f.symbol, f.entry_price, f.entry_utc
            )
            SELECT
                trade_date,
                expiry,
                symbol,
                entry_price,
                entry_utc,
                peak_price,
                peak_utc,
                exit_price,
                'delta_ticks' AS source
            FROM post
            """,
            [trade_dates, expiries, entry_utcs, expiry_utcs, req.min_premium_usd, req.max_premium_usd],
        ).fetchall()

        covered_dates = {r[0] for r in delta_rows}

        # 2) Fallback to 1m candles for Delta-era dates without ticks
        candle_rows = []
        if has_candles:
            missing_delta = [w for w in windows if w[0] not in covered_dates and w[1] >= option_ticks.DERIBIT_CUTOFF_EXPIRY]
            if missing_delta:
                c_td = [w[0] for w in missing_delta]
                c_exp = [w[1] for w in missing_delta]
                c_en = [w[2] for w in missing_delta]
                c_ex = [w[3] for w in missing_delta]
                candle_rows = db.execute(
                    f"""
                    WITH win AS (
                        SELECT
                            unnest($1::DATE[]) AS trade_date,
                            unnest($2::DATE[]) AS expiry,
                            unnest($3::TIMESTAMP[]) AS entry_utc,
                            unnest($4::TIMESTAMP[]) AS expiry_utc
                    ),
                    filtered AS (
                        SELECT
                            w.trade_date,
                            c.expiry,
                            c.symbol,
                            c.close AS price,
                            c.high AS high_price,
                            c.time_utc AS traded_at
                        FROM candles.candles_1m c
                        JOIN win w
                          ON c.expiry = w.expiry
                         AND c.time_utc >= w.entry_utc
                         AND c.time_utc <= w.expiry_utc
                        WHERE c.candle_type = 'trade' {side_filter}
                    ),
                    first_entry AS (
                        SELECT
                            trade_date,
                            expiry,
                            symbol,
                            arg_min(price, traded_at) AS entry_price,
                            min(traded_at) AS entry_utc
                        FROM filtered
                        WHERE price BETWEEN $5 AND $6
                        GROUP BY trade_date, expiry, symbol
                    ),
                    post AS (
                        SELECT
                            f.trade_date,
                            f.expiry,
                            f.symbol,
                            f.entry_price,
                            f.entry_utc,
                            max(t.high_price) AS peak_price,
                            arg_max(t.traded_at, (t.high_price, t.traded_at)) AS peak_utc,
                            arg_max(t.price, t.traded_at) AS exit_price
                        FROM first_entry f
                        JOIN filtered t
                          ON t.trade_date = f.trade_date
                         AND t.expiry = f.expiry
                         AND t.symbol = f.symbol
                         AND t.traded_at >= f.entry_utc
                        GROUP BY f.trade_date, f.expiry, f.symbol, f.entry_price, f.entry_utc
                    )
                    SELECT
                        trade_date,
                        expiry,
                        symbol,
                        entry_price,
                        entry_utc,
                        peak_price,
                        peak_utc,
                        exit_price,
                        'delta_1m' AS source
                    FROM post
                    """,
                    [c_td, c_exp, c_en, c_ex, req.min_premium_usd, req.max_premium_usd],
                ).fetchall()

        # 3) Deribit daily ticks for pre-2023-12-29 dates
        deribit_rows = []
        if has_deribit:
            deribit_wins = [w for w in windows if w[1] < option_ticks.DERIBIT_CUTOFF_EXPIRY]
            if deribit_wins:
                d_td = [w[0] for w in deribit_wins]
                d_exp = [w[1] for w in deribit_wins]
                d_en = [w[2] for w in deribit_wins]
                d_ex = [w[3] for w in deribit_wins]
                deribit_rows = db.execute(
                    f"""
                    WITH win AS (
                        SELECT
                            unnest($1::DATE[]) AS trade_date,
                            unnest($2::DATE[]) AS expiry,
                            unnest($3::TIMESTAMP[]) AS entry_utc,
                            unnest($4::TIMESTAMP[]) AS expiry_utc
                    ),
                    filtered AS (
                        SELECT
                            w.trade_date,
                            t.expiry,
                            t.symbol,
                            CAST(t.price AS DOUBLE) AS price,
                            t.traded_at,
                            t.sequence
                        FROM deribit.ticks t
                        JOIN win w
                          ON t.expiry = w.expiry
                         AND t.traded_at >= w.entry_utc
                         AND t.traded_at <= w.expiry_utc
                        WHERE 1=1 {side_filter}
                    ),
                    first_entry AS (
                        SELECT
                            trade_date,
                            expiry,
                            symbol,
                            arg_min(price, (traded_at, sequence)) AS entry_price,
                            arg_min(traded_at, (traded_at, sequence)) AS entry_utc,
                            arg_min(sequence, (traded_at, sequence)) AS entry_seq
                        FROM filtered
                        WHERE price BETWEEN $5 AND $6
                        GROUP BY trade_date, expiry, symbol
                    ),
                    post AS (
                        SELECT
                            f.trade_date,
                            f.expiry,
                            f.symbol,
                            f.entry_price,
                            f.entry_utc,
                            max(t.price) AS peak_price,
                            arg_max(t.traded_at, (t.price, t.traded_at)) AS peak_utc,
                            arg_max(t.price, (t.traded_at, t.sequence)) AS exit_price
                        FROM first_entry f
                        JOIN filtered t
                          ON t.trade_date = f.trade_date
                         AND t.expiry = f.expiry
                         AND t.symbol = f.symbol
                         AND (t.traded_at > f.entry_utc OR (t.traded_at = f.entry_utc AND t.sequence >= f.entry_seq))
                        GROUP BY f.trade_date, f.expiry, f.symbol, f.entry_price, f.entry_utc
                    )
                    SELECT
                        trade_date,
                        expiry,
                        symbol,
                        entry_price,
                        entry_utc,
                        peak_price,
                        peak_utc,
                        exit_price,
                        'deribit_ticks' AS source
                    FROM post
                    """,
                    [d_td, d_exp, d_en, d_ex, req.min_premium_usd, req.max_premium_usd],
                ).fetchall()

        all_rows = [*delta_rows, *candle_rows, *deribit_rows]
    finally:
        db.close()

    trades = []
    signal_dates = set()
    target_hits = 0
    best_mult = 0.0
    mult_sum = 0.0
    total_cost = 0.0
    target_exit_net = 0.0
    peak_net = 0.0

    for td, exp, sym, ep, e_utc, pp, p_utc, xp, src in all_rows:
        entry_p = float(ep)
        peak_p = float(pp)
        exit_p = float(xp)
        if entry_p <= 0:
            continue
        mult = round(peak_p / entry_p, 2)
        hit = mult >= req.min_multiplier
        signal_dates.add(td)
        if hit:
            target_hits += 1
        best_mult = max(best_mult, mult)
        mult_sum += mult

        cost_usd = mark_pnl(0.0, entry_p, req.lot_size)
        target_exit_price = entry_p * req.min_multiplier if hit else exit_p
        t_pnl = mark_pnl(entry_p, target_exit_price, req.lot_size)
        p_pnl = mark_pnl(entry_p, peak_p, req.lot_size)
        total_cost += cost_usd
        target_exit_net += t_pnl
        peak_net += p_pnl

        trades.append({
            "trade_date": td.isoformat(),
            "expiry_date": exp.isoformat(),
            "symbol": sym,
            "option_type": _symbol_option_side(sym),
            "entry_time_ist": _to_ist_iso(e_utc),
            "entry_price_usd": round(entry_p, 2),
            "peak_price_usd": round(peak_p, 2),
            "peak_time_ist": _to_ist_iso(p_utc),
            "exit_price_usd": round(exit_p, 2),
            "peak_multiple": mult,
            "hit_target": hit,
            "cost_usd": round(cost_usd, 2),
            "target_exit_pnl_usd": round(t_pnl, 2),
            "peak_pnl_usd": round(p_pnl, 2),
            "source": src,
        })

    # Sort hits first, then by peak_multiple descending
    trades.sort(key=lambda r: (r["hit_target"], r["peak_multiple"]), reverse=True)

    total_q = len(trades)
    return {
        "summary": {
            "days_scanned": len(windows),
            "days_with_signals": len(signal_dates),
            "total_qualifying_contracts": total_q,
            "target_hits_count": target_hits,
            "hit_rate_pct": round((target_hits / total_q) * 100, 2) if total_q else 0.0,
            "best_multiple": round(best_mult, 2),
            "avg_peak_multiple": round(mult_sum / total_q, 2) if total_q else 0.0,
            "total_cost_usd": round(total_cost, 2),
            "target_exit_net_pnl_usd": round(target_exit_net, 2),
            "peak_net_pnl_usd": round(peak_net, 2),
        },
        "trades": trades[:2000],
    }
