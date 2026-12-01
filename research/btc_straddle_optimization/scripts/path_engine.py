"""Cached causal quote-path extractor & fast exact-parity straddle simulator.

Reuses the authoritative `option_ticks`, `automation`, and `btc_atm_straddle`
selection and quote-pairing logic in read-only mode, caching per-entry-hour
causal quote paths to `state/paths_cache/` so tens of thousands of
(exit_time, weekdays, breakeven, trailing_sl, sl/tp, cost_model) combinations
can be evaluated in milliseconds with validated parity.
"""
from __future__ import annotations

import gzip
import os
import pickle
import sys
from bisect import bisect_left, bisect_right
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor, as_completed
from contextlib import closing
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
from heapq import merge as heapq_merge
from operator import itemgetter
from pathlib import Path
from statistics import median
from time import perf_counter

import numpy as np
import psutil

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
os.environ.setdefault("API_TOKEN", "local-research")
os.environ.setdefault("BACKTEST_DATA_SOURCE", "local")
os.environ.setdefault("OPTIONS_CACHE_DIR", "/tmp/research_tick_cache")

from app.backtesting.automation import (  # noqa: E402
    _clock_for_offset,
    _deribit_entry_stamp,
    _deribit_exit_stamp,
    clock_at,
    epoch,
)
from app.services import option_ticks  # noqa: E402
from app.strategies.btc_atm_straddle import (  # noqa: E402
    BTC_PER_LOT,
    IST,
    atm_strike,
)
from scripts.sweep_straddle import EXPIRY_MINUTE, MINUTES, expiry_timestamp  # noqa: E402

RESEARCH_DIR = Path(__file__).resolve().parents[1]
PATHS_DIR = RESEARCH_DIR / "state" / "paths_cache"
ZERO = Decimal(0)


@dataclass(slots=True)
class CachedSession:
    entry_day: date
    expiry_day: date
    weekday: int  # 0=Mon .. 6=Sun (IST entry_day)
    entry_hhmm: str
    entry_epoch: float
    expiry_epoch: float
    spot: float
    strike: float
    call_symbol: str
    put_symbol: str
    call_entry: float
    put_entry: float
    is_deribit: bool
    data_source: str
    stamps: np.ndarray  # float64 UTC epoch seconds
    calls: np.ndarray   # float64
    puts: np.ndarray    # float64


def _hhmm_to_offset(hhmm: str) -> int:
    hh, mm = map(int, hhmm.split(":"))
    return (hh * 60 + mm - EXPIRY_MINUTE) % MINUTES


def _offset_to_hhmm(offset: int) -> str:
    hh, mm = _clock_for_offset(offset)
    return f"{hh:02d}:{mm:02d}"


def _extract_expiry_batch(args: tuple[list[date], list[str], date, date]) -> dict[str, list[CachedSession]]:
    try:
        os.nice(10)
    except OSError:
        pass
    expiries, entry_hhmms, start_d, end_d = args
    entry_offsets = [(_hhmm_to_offset(h), h) for h in entry_hhmms]
    out: dict[str, list[CachedSession]] = {h: [] for h in entry_hhmms}

    with closing(option_ticks.connect(ROOT / "options-data")) as store:
        has_candles = option_ticks.has_candles(store)
        has_deribit = option_ticks.has_deribit(store)
        observed_through = option_ticks.utc_time(datetime(2026, 11, 28, 17, 30, tzinfo=IST).timestamp())

        for expiry in expiries:
            is_deribit = has_deribit and expiry < option_ticks.DERIBIT_CUTOFF_EXPIRY
            if is_deribit:
                end = option_ticks.utc_time(
                    datetime.combine(expiry, option_ticks.DERIBIT_EXPIRY, IST).timestamp()
                )
                start = end - timedelta(days=1)
                calendars = {off: _deribit_entry_stamp(expiry, off) for off, _ in entry_offsets}
            else:
                end = option_ticks.utc_time(expiry_timestamp(expiry))
                start = end - timedelta(days=1)
                calendars = {
                    off: (
                        clock_at(start, off),
                        expiry - timedelta(days=EXPIRY_MINUTE + off < MINUTES),
                    )
                    for off, _ in entry_offsets
                }

            if not any(start_d <= day <= end_d and stamp < observed_through for stamp, day in calendars.values()):
                continue

            last = min(end, observed_through)
            warm = option_ticks.DERIBIT_FRESHNESS if is_deribit else option_ticks.FRESHNESS
            first = min(stamp for stamp, _ in calendars.values()) - warm
            ticks = option_ticks.events(store, expiry, first - timedelta(microseconds=1), last)
            histories: dict[str, list] = defaultdict(list)
            for tick in ticks:
                histories[tick[1]].append(tick)

            index_bars = []
            candle_rows = []
            candle_open_by_time: dict = defaultdict(dict)
            candle_close_histories: dict[str, list] = defaultdict(list)
            covered_buckets = None
            if is_deribit:
                index_bars = store.execute(
                    "SELECT time_utc, close FROM deribit.index_1m WHERE time_utc >= ? AND time_utc <= ? ORDER BY time_utc",
                    [first - timedelta(minutes=5), last],
                ).fetchall()
            elif has_candles:
                index_bars = store.execute(
                    "SELECT time_utc, close FROM candles.index_1m WHERE time_utc >= ? AND time_utc <= ? ORDER BY time_utc",
                    [first - timedelta(minutes=5), last],
                ).fetchall()
                raw_c = store.execute(
                    """
                    SELECT time_utc, symbol, candle_type, open, close
                    FROM candles.candles_1m
                    WHERE expiry = ? AND time_utc >= ? AND time_utc <= ?
                    ORDER BY time_utc, CASE WHEN candle_type = 'trade' THEN 0 ELSE 1 END
                    """,
                    [expiry, first - timedelta(minutes=2), last],
                ).fetchall()
                best_close = {}
                best_open = {}
                for t_utc, sym, ctype, open_px, close_px in raw_c:
                    if open_px is not None and open_px > 0 and (t_utc, sym) not in best_open:
                        best_open[(t_utc, sym)] = Decimal(str(open_px))
                        candle_open_by_time[t_utc][sym] = Decimal(str(open_px))
                    q_at = t_utc + timedelta(minutes=1)
                    if close_px is not None and close_px > 0 and q_at <= last and (q_at, sym) not in best_close:
                        best_close[(q_at, sym)] = (q_at, sym, Decimal(str(close_px)), ctype)
                candle_rows = sorted(best_close.values(), key=itemgetter(0, 1))
                for row in candle_rows:
                    candle_close_histories[row[1]].append(row)
                if candle_rows:
                    covered_buckets = option_ticks.covered_tick_buckets(store, first, last)

            # Scheduled minute boundaries for every 5m up to expiry (supports 1h/30m/15m/5m exits!)
            all_sched_5m = []
            cur_s = (first + warm).replace(second=0, microsecond=0)
            while cur_s <= last:
                all_sched_5m.append(cur_s)
                cur_s += timedelta(minutes=5)
            if last not in all_sched_5m:
                all_sched_5m.append(last)

            latest_ticks: dict = {}
            latest_candles: dict = {}
            tick_cursor = 0
            candle_cursor = 0
            idx_cursor = 0
            time_key = itemgetter(0)

            for off, hhmm in sorted(entry_offsets, key=itemgetter(0)):
                stamp, entry_day = calendars[off]
                if not start_d <= entry_day <= end_d or stamp >= last:
                    continue
                while tick_cursor < len(ticks) and ticks[tick_cursor][0] <= stamp:
                    t_at, sym, px = ticks[tick_cursor]
                    latest_ticks[sym] = (t_at, px)
                    tick_cursor += 1
                while candle_cursor < len(candle_rows) and candle_rows[candle_cursor][0] <= stamp:
                    c_at, sym, c_px, _ = candle_rows[candle_cursor]
                    latest_candles[sym] = (c_at, c_px)
                    candle_cursor += 1
                while idx_cursor + 1 < len(index_bars) and index_bars[idx_cursor + 1][0] <= stamp:
                    idx_cursor += 1

                spot_override = None
                spot_lookback = timedelta(minutes=15 if is_deribit else 5)
                if index_bars and index_bars[idx_cursor][0] <= stamp and index_bars[idx_cursor][0] >= stamp - spot_lookback:
                    spot_override = Decimal(str(index_bars[idx_cursor][1]))

                if not has_candles and not candle_rows and not spot_override:
                    selection = option_ticks.select_pair(latest_ticks, stamp)
                else:
                    oldest = stamp - (option_ticks.DERIBIT_FRESHNESS if is_deribit else option_ticks.FRESHNESS)
                    combined = {s: (ts, px) for s, (ts, px) in latest_ticks.items() if ts >= oldest and px > 0}
                    for s, (ts, px) in latest_candles.items():
                        if s not in combined and ts >= oldest:
                            combined[s] = (ts, px)
                    for s, o_px in candle_open_by_time.get(stamp, {}).items():
                        if s not in combined:
                            combined[s] = (stamp, o_px)
                    pairs = option_ticks.paired_prices(
                        combined, stamp, freshness=(option_ticks.DERIBIT_FRESHNESS if is_deribit else option_ticks.FRESHNESS)
                    )
                    if pairs:
                        spot = (
                            spot_override
                            if spot_override and spot_override > 0
                            else median(k + c[1] - p[1] for k, (c, p) in pairs.items())
                        )
                        chosen_k = atm_strike(list(pairs), spot) if spot > 0 else None
                        selection = (spot, chosen_k, pairs[chosen_k]) if chosen_k is not None else None
                    else:
                        selection = None

                if selection is None:
                    continue
                spot, strike, opening = selection
                call_sym, put_sym = opening[0][0], opening[1][0]
                call_entry_px, put_entry_px = float(opening[0][1]), float(opening[1][1])
                if call_entry_px + put_entry_px <= 0:
                    continue

                merged_ticks = heapq_merge(
                    histories[call_sym][bisect_right(histories[call_sym], stamp, key=time_key):],
                    histories[put_sym][bisect_right(histories[put_sym], stamp, key=time_key):],
                    key=time_key,
                )
                sched_iter = (s for s in all_sched_5m if stamp < s <= last)
                if candle_close_histories and not is_deribit:
                    merged_candles = heapq_merge(
                        candle_close_histories[call_sym][bisect_right(candle_close_histories[call_sym], stamp, key=time_key):],
                        candle_close_histories[put_sym][bisect_right(candle_close_histories[put_sym], stamp, key=time_key):],
                        key=time_key,
                    )
                    q_list = [
                        (epoch(m), float(cp), float(pp))
                        for m, cp, pp, _ in option_ticks.paired_quotes_hybrid(
                            opening, merged_ticks, merged_candles, sched_iter, covered_buckets=covered_buckets
                        )
                    ]
                    src = "hybrid"
                else:
                    expiry_settlement = None
                    if is_deribit and end <= last and index_bars:
                        end_spot = Decimal(str(index_bars[-1][1]))
                        if end_spot > 0:
                            expiry_settlement = (
                                end,
                                max(ZERO, end_spot - Decimal(strike)),
                                max(ZERO, Decimal(strike) - end_spot),
                            )
                    q_list = [
                        (epoch(m), float(cp), float(pp))
                        for m, cp, pp in option_ticks.paired_quotes(
                            opening,
                            merged_ticks,
                            sched_iter,
                            freshness=(option_ticks.DERIBIT_HOLD_FRESHNESS if is_deribit else option_ticks.FRESHNESS),
                            expiry_settlement=expiry_settlement,
                        )
                    ]
                    src = "deribit_ticks" if is_deribit else "ticks"

                if not q_list:
                    continue
                arr_s = np.fromiter((q[0] for q in q_list), dtype=np.float64, count=len(q_list))
                arr_c = np.fromiter((q[1] for q in q_list), dtype=np.float64, count=len(q_list))
                arr_p = np.fromiter((q[2] for q in q_list), dtype=np.float64, count=len(q_list))
                out[hhmm].append(
                    CachedSession(
                        entry_day=entry_day,
                        expiry_day=expiry,
                        weekday=entry_day.weekday(),
                        entry_hhmm=hhmm,
                        entry_epoch=epoch(stamp),
                        expiry_epoch=epoch(end),
                        spot=float(spot),
                        strike=float(strike),
                        call_symbol=call_sym,
                        put_symbol=put_sym,
                        call_entry=call_entry_px,
                        put_entry=put_entry_px,
                        is_deribit=is_deribit,
                        data_source=src,
                        stamps=arr_s,
                        calls=arr_c,
                        puts=arr_p,
                    )
                )
    return out


def build_cache(entry_hhmms: list[str], start_d: date, end_d: date, max_workers: int = 4) -> None:
    PATHS_DIR.mkdir(parents=True, exist_ok=True)
    missing_hhmms = [h for h in entry_hhmms if not (PATHS_DIR / f"entry_{h.replace(':', '')}.pkl.gz").is_file()]
    if not missing_hhmms:
        print(f"All {len(entry_hhmms)} entry-hour caches already exist.")
        return

    all_expiries = [start_d + timedelta(days=i) for i in range((end_d - start_d).days + 2)]
    # Chunk expiries into ~100-day batches to keep memory low
    batch_size = 120
    batches = [
        (all_expiries[i : i + batch_size], missing_hhmms, start_d, end_d)
        for i in range(0, len(all_expiries), batch_size)
    ]
    merged: dict[str, list[CachedSession]] = {h: [] for h in missing_hhmms}
    t0 = perf_counter()
    with ProcessPoolExecutor(max_workers=max_workers) as pool:
        futs = [pool.submit(_extract_expiry_batch, b) for b in batches]
        for idx, fut in enumerate(as_completed(futs), 1):
            res = fut.result()
            for h, sess_list in res.items():
                merged[h].extend(sess_list)
            print(f"Batch {idx}/{len(batches)} done ({perf_counter() - t0:.1f}s, RAM {psutil.virtual_memory().percent}%)")

    for h, sess_list in merged.items():
        sess_list.sort(key=lambda s: s.entry_day)
        out_file = PATHS_DIR / f"entry_{h.replace(':', '')}.pkl.gz"
        with gzip.open(out_file, "wb", compresslevel=3) as fh:
            pickle.dump(sess_list, fh, protocol=pickle.HIGHEST_PROTOCOL)
    print(f"Cached {len(missing_hhmms)} entry hours in {perf_counter() - t0:.1f}s")


def load_entry_sessions(entry_hhmm: str) -> list[CachedSession]:
    path = PATHS_DIR / f"entry_{entry_hhmm.replace(':', '')}.pkl.gz"
    with gzip.open(path, "rb") as fh:
        return pickle.load(fh)


def _exit_epoch_for(sess: CachedSession, exit_hhmm: str | None) -> float:
    if exit_hhmm is None or exit_hhmm == "expiry":
        return sess.expiry_epoch
    eh, em = map(int, sess.entry_hhmm.split(":"))
    xh, xm = map(int, exit_hhmm.split(":"))
    next_day = (xh, xm) <= (eh, em)
    exit_dt = datetime.combine(
        sess.entry_day + timedelta(days=next_day),
        time(xh, xm),
        IST,
    )
    return min(exit_dt.timestamp(), sess.expiry_epoch)


def simulate_sessions(
    sessions: list[CachedSession],
    *,
    exit_hhmm: str | None = None,
    weekdays: set[int] | None = None,
    sl_pct: float = 50.0,
    tp_pct: float = 50.0,
    be_enabled: bool = False,
    be_act_usd: float = 12.0,
    be_buf_usd: float = 1.0,
    trail_enabled: bool = False,
    trail_act_usd: float = 15.0,
    trail_off_usd: float = 4.0,
    fee_bps: float = 0.0,
    slippage_points: float = 0.0,
    lot_size: int = 100,
    return_trades: bool = False,
) -> dict:
    """Fast exact-parity straddle simulation over cached causal quote paths."""
    usd_per_pt = lot_size * float(BTC_PER_LOT)  # 0.1 USD per point for 100 lots
    be_act_pts = be_act_usd / usd_per_pt if be_enabled else 0.0
    be_buf_pts = be_buf_usd / usd_per_pt if be_enabled else 0.0
    trail_act_pts = trail_act_usd / usd_per_pt if trail_enabled else 0.0
    trail_off_pts = trail_off_usd / usd_per_pt if trail_enabled else 0.0
    has_costs = fee_bps > 0 or slippage_points > 0
    fee_rate = fee_bps / 10_000.0

    trades = [] if return_trades else None
    pnls_usd: list[float] = []
    dates: list[date] = []
    exit_counts = {"stop_loss": 0, "take_profit": 0, "breakeven_stop": 0, "trailing_stop_loss": 0, "scheduled_exit": 0}
    sources = {"deribit_ticks": 0, "ticks": 0, "hybrid": 0}
    total_fees_usd = 0.0
    total_slip_usd = 0.0
    be_activations = 0
    trail_activations = 0
    mfe_list: list[float] = []
    mae_list: list[float] = []

    for s in sessions:
        if weekdays is not None and s.weekday not in weekdays:
            continue
        exit_ep = _exit_epoch_for(s, exit_hhmm)
        if exit_ep <= s.entry_epoch:
            continue
        stamps = s.stamps
        # Find last index <= exit_ep
        end_idx = int(np.searchsorted(stamps, exit_ep, side="right"))
        if end_idx <= 0:
            continue
        # Ensure we have a quote at or near exit_ep (matching trades_at_exits scheduled_exit)
        credit = s.call_entry + s.put_entry
        stop_px = credit * (1.0 + sl_pct / 100.0)
        target_px = credit * (1.0 - tp_pct / 100.0)

        calls = s.calls
        puts = s.puts
        peak = 0.0
        trough = 0.0
        locked_floor: float | None = None
        be_hit = False
        trail_hit = False

        reason = "scheduled_exit"
        exit_idx = end_idx - 1
        fill_px = float(calls[exit_idx] + puts[exit_idx])

        for i in range(end_idx):
            c_px = float(calls[i])
            p_px = float(puts[i])
            prem = c_px + p_px
            raw_pnl = credit - prem
            if raw_pnl > peak:
                peak = raw_pnl
            if raw_pnl < trough:
                trough = raw_pnl

            be_floor = None
            trail_floor = None
            if be_enabled and peak >= be_act_pts:
                be_hit = True
                cost_pts = 0.0
                if has_costs and s.spot > 0:
                    notional_fee = s.spot * fee_rate
                    for px in (s.call_entry, s.put_entry, c_px, p_px):
                        if px > 0:
                            cost_pts += min(notional_fee, px * 0.10)
                    cost_pts += max(slippage_points, 0.0)
                be_floor = cost_pts + be_buf_pts
            if trail_enabled and trail_off_pts > 0 and peak >= trail_act_pts:
                trail_hit = True
                trail_floor = peak - trail_off_pts

            if be_floor is not None or trail_floor is not None:
                cand = be_floor if trail_floor is None else (trail_floor if be_floor is None else max(be_floor, trail_floor))
                locked_floor = cand if locked_floor is None else max(locked_floor, cand)

            if prem >= stop_px:
                reason = "stop_loss"
                exit_idx = i
                fill_px = prem
                break
            if prem <= target_px:
                reason = "take_profit"
                exit_idx = i
                fill_px = prem
                break
            if locked_floor is not None and raw_pnl <= locked_floor:
                reason = "trailing_stop_loss" if (trail_floor is not None and locked_floor == trail_floor) else "breakeven_stop"
                exit_idx = i
                fill_px = max(0.0, credit - locked_floor)
                break

        gross_pts = credit - fill_px
        fee_pts = 0.0
        slip_pts = 0.0
        if has_costs:
            if fee_bps > 0 and s.spot > 0:
                notional_fee = s.spot * fee_rate
                c_ex = float(calls[exit_idx])
                p_ex = float(puts[exit_idx])
                for px in (s.call_entry, s.put_entry, c_ex, p_ex):
                    if px > 0:
                        fee_pts += min(notional_fee, px * 0.10)
            slip_pts = max(slippage_points, 0.0)

        net_pts = gross_pts - fee_pts - slip_pts
        net_usd = net_pts * usd_per_pt
        pnls_usd.append(net_usd)
        dates.append(s.entry_day)
        exit_counts[reason] += 1
        sources[s.data_source] = sources.get(s.data_source, 0) + 1
        total_fees_usd += fee_pts * usd_per_pt
        total_slip_usd += slip_pts * usd_per_pt
        if be_hit:
            be_activations += 1
        if trail_hit:
            trail_activations += 1
        mfe_list.append(peak * usd_per_pt)
        mae_list.append(trough * usd_per_pt)

        if trades is not None:
            trades.append({
                "date": s.entry_day.isoformat(),
                "weekday": s.weekday,
                "expiry": s.expiry_day.isoformat(),
                "spot": s.spot,
                "strike": s.strike,
                "call_symbol": s.call_symbol,
                "put_symbol": s.put_symbol,
                "credit_pts": round(credit, 4),
                "fill_pts": round(fill_px, 4),
                "gross_usd": round(gross_pts * usd_per_pt, 4),
                "fees_usd": round(fee_pts * usd_per_pt, 4),
                "slip_usd": round(slip_pts * usd_per_pt, 4),
                "net_usd": round(net_usd, 4),
                "exit_reason": reason,
                "exit_epoch": float(stamps[exit_idx]),
                "holding_minutes": round((float(stamps[exit_idx]) - s.entry_epoch) / 60.0, 1),
                "mfe_usd": round(peak * usd_per_pt, 2),
                "mae_usd": round(trough * usd_per_pt, 2),
                "data_source": s.data_source,
            })

    return {
        "pnls_usd": pnls_usd,
        "dates": dates,
        "exit_counts": exit_counts,
        "sources": sources,
        "total_fees_usd": round(total_fees_usd, 2),
        "total_slip_usd": round(total_slip_usd, 2),
        "be_activations": be_activations,
        "trail_activations": trail_activations,
        "avg_mfe_usd": round(float(np.mean(mfe_list)), 2) if mfe_list else 0.0,
        "avg_mae_usd": round(float(np.mean(mae_list)), 2) if mae_list else 0.0,
        "trades": trades,
    }


if __name__ == "__main__":
    hours = [f"{h:02d}:00" for h in range(24)]
    build_cache(hours, date(2020, 2, 4), date(2026, 11, 28), max_workers=4)
