"""Gold (XAUT) ATM Short Straddle backtester powered by live/historical Delta Exchange API candles."""

from __future__ import annotations

import asyncio
from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from math import erf, exp, log, sqrt
from typing import Any

import duckdb

from app.core.config import settings
from app.integrations.delta_exchange.client import (
    public_history_candles,
    public_option_tickers,
    public_xaut_spot,
)
from app.services.algo_engine import (
    GOLD_SETTLEMENT_UTC,
    evaluate_trailing_stop_loss,
)
from app.services.finance_math import (
    DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    DEFAULT_OPTION_TAKER_FEE_RATE,
    GST_ON_FEES,
    INR_PER_USD,
    OPTION_FEE_PREMIUM_CAP,
)
from app.services.portfolio_services import IST

XAUT_CONTRACT_VALUE = DEFAULT_BTC_OPTION_CONTRACT_VALUE  # 0.001 XAUT per contract
XAUT_STRIKE_STEP = 10
XAUT_SETTLEMENT_IST = datetime.combine(date(2026, 1, 1), GOLD_SETTLEMENT_UTC, UTC).astimezone(IST).time()  # 21:30 IST
XAUT_OPTIONS_FIRST_EXPIRY_DATE = date(2026, 7, 23)


@dataclass(frozen=True)
class GoldOptionsStraddleConfig:
    start_date: date
    end_date: date
    entry_time_ist: str = "22:00"
    exit_time_ist: str | None = "09:00"
    exit_next_day: bool = True
    weekdays: tuple[int, ...] = (0, 1, 2, 3, 4, 5, 6)
    lots_per_leg: int = 100
    initial_capital_usd: float = 100.0
    sideways_filter_enabled: bool = False
    max_spot_move_pct: float = 1.2
    sl_value: float = 50.0
    sl_unit: str = "percent"  # percent | points | usd
    tp_value: float = 50.0
    tp_unit: str = "percent"
    breakeven_enabled: bool = True
    breakeven_activation_usd: float = 20.0
    breakeven_activation_unit: str = "percent"
    breakeven_buffer_usd: float = 1.0
    trailing_sl_enabled: bool = True
    trailing_activation_usd: float = 20.0
    trailing_activation_unit: str = "percent"
    trailing_offset_usd: float = 50.0
    trailing_offset_unit: str = "percent"
    disable_tp_on_trailing: bool = False
    fee_bps: float = 0.0
    slippage_points: float = 0.0
    include_simulated: bool = True


def _parse_hhmm(hhmm: str) -> time:
    hh, mm = map(int, hhmm.strip().split(":"))
    return time(hh, mm)


def _session_schedule(day: date, cfg: GoldOptionsStraddleConfig) -> tuple[date, datetime, datetime, datetime]:
    """Return (expiry_day, entry_dt_ist, exit_dt_ist, expiry_dt_ist) using real 21:30 IST XAUT settlement."""
    entry_clk = _parse_hhmm(cfg.entry_time_ist)
    entry_dt = datetime.combine(day, entry_clk, IST)
    expiry_day = day + timedelta(days=1 if entry_clk >= XAUT_SETTLEMENT_IST else 0)
    expiry_dt = datetime.combine(expiry_day, XAUT_SETTLEMENT_IST, IST)
    if cfg.exit_time_ist:
        exit_clk = _parse_hhmm(cfg.exit_time_ist)
        exit_day = day + timedelta(days=1 if (cfg.exit_next_day or exit_clk <= entry_clk) else 0)
        exit_dt = min(datetime.combine(exit_day, exit_clk, IST), expiry_dt)
        if exit_dt <= entry_dt:
            exit_dt = expiry_dt
    else:
        exit_dt = expiry_dt
    return expiry_day, entry_dt, exit_dt, expiry_dt


def _load_local_spot_series(start_ts: int, end_ts: int, resolution: str = "5m") -> dict[int, float]:
    """Load spot close prices from local ZSTD Parquet archives (Delta XAUTUSD, Bitfinex XAUT, Dukascopy XAUUSD)."""
    root = settings.gold_data_dir
    bucket_secs = 60 if resolution == "1m" else 300
    # Priority order: lowest -> highest so Delta XAUT overrides Bitfinex XAUT overrides Dukascopy XAUUSD
    sources = [
        root / "candles" / "trade" / "XAUUSD",
        root / "candles" / "index" / "XAUT_BITFINEX",
        root / "candles" / "trade" / "XAUTUSD",
        root / "candles" / "index" / ".DEXAUTUSD",
    ]
    by_ts: dict[int, float] = {}
    con = duckdb.connect()
    try:
        for folder in sources:
            files = sorted(str(p) for p in folder.glob("*.parquet")) if folder.is_dir() else []
            if not files:
                continue
            rows = con.execute(
                f"""
                SELECT (time_s / {bucket_secs}) * {bucket_secs} AS bucket_ts, arg_max(close, time_s) AS c
                FROM read_parquet(?)
                WHERE time_s >= ? AND time_s <= ? AND close > 0
                GROUP BY 1
                ORDER BY 1 ASC
                """,
                [files, start_ts, end_ts],
            ).fetchall()
            for ts_val, close_val in rows:
                if ts_val is not None and close_val is not None:
                    by_ts[int(ts_val)] = float(close_val)
    except duckdb.Error:
        return by_ts
    finally:
        con.close()
    return by_ts


def _local_spot_min_date() -> str | None:
    root = settings.gold_data_dir
    folders = [
        root / "candles" / "trade" / "XAUUSD",
        root / "candles" / "index" / "XAUT_BITFINEX",
        root / "candles" / "trade" / "XAUTUSD",
        root / "candles" / "index" / ".DEXAUTUSD",
    ]
    files = [str(p) for f in folders if f.is_dir() for p in f.glob("*.parquet")]
    if not files:
        return None
    con = duckdb.connect()
    try:
        row = con.execute("SELECT min(time_s) FROM read_parquet(?)", [files]).fetchone()
        if row and row[0]:
            return datetime.fromtimestamp(int(row[0]), IST).date().isoformat()
    except duckdb.Error:
        return None
    finally:
        con.close()
    return None


async def _fetch_spot_series(start_ts: int, end_ts: int, resolution: str = "5m") -> tuple[list[int], list[float]]:
    """Load local multi-year Gold spot candles and overlay recent/API `.DEXAUTUSD` candles."""
    by_ts = _load_local_spot_series(start_ts, end_ts, resolution)
    local_max = max(by_ts) if by_ts else start_ts - 1
    # Query Delta Exchange API for short/recent windows (<= 30 days) or any uncovered tail
    if (end_ts - start_ts) <= 30 * 86400 or local_max < end_ts - 900:
        fetch_start = start_ts if (end_ts - start_ts) <= 30 * 86400 else max(start_ts, local_max + 1)
        step_secs = 60 if resolution == "1m" else 300
        max_window = step_secs * 3500
        chunks = []
        cur = fetch_start
        while cur < end_ts:
            nxt = min(end_ts, cur + max_window)
            chunks.append((cur, nxt))
            cur = nxt + 1
        results = await asyncio.gather(
            *(public_history_candles(".DEXAUTUSD", resolution, a, b) for a, b in chunks)
        )
        for rows in results:
            for bar in rows:
                ts = int(bar.get("time") or 0)
                px = bar.get("close")
                if ts > 0 and px is not None and float(px) > 0:
                    by_ts[ts] = float(px)
    times = sorted(by_ts)
    return times, [by_ts[t] for t in times]


def _spot_at(times: list[int], prices: list[float], target_ts: int) -> float | None:
    if not times:
        return None
    idx = bisect_right(times, target_ts) - 1
    if idx < 0:
        return prices[0] if abs(times[0] - target_ts) <= 900 else None
    if target_ts - times[idx] <= 3600:
        return prices[idx]
    return None


def _spot_move_pct_before(times: list[int], prices: list[float], entry_ts: int, window_sec: int = 7200) -> float:
    lo = bisect_right(times, entry_ts - window_sec)
    hi = bisect_right(times, entry_ts)
    sub = prices[lo:hi]
    if len(sub) < 2:
        return 0.0
    avg = sum(sub) / len(sub)
    return round(((max(sub) - min(sub)) / avg) * 100.0, 3) if avg > 0 else 0.0


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + erf(x / sqrt(2.0)))


def _bs_call_put(spot: float, strike: float, t_years: float, iv: float) -> tuple[float, float]:
    """Black-Scholes (r=0) European call & put mark prices for daily settled XAUT options."""
    if t_years <= 1e-7 or iv <= 0:
        return max(0.0, spot - strike), max(0.0, strike - spot)
    vol_sqrt_t = iv * sqrt(t_years)
    d1 = (log(spot / strike) + 0.5 * iv * iv * t_years) / vol_sqrt_t
    d2 = d1 - vol_sqrt_t
    call = max(0.0, spot * _norm_cdf(d1) - strike * _norm_cdf(d2))
    put = max(0.0, strike * _norm_cdf(-d2) - spot * _norm_cdf(-d1))
    return call, put


def _realized_iv(times: list[int], prices: list[float], entry_ts: int) -> float:
    """Estimate annualized IV from trailing 14d hourly spot log returns, calibrated to XAUT options."""
    lo = bisect_left(times, entry_ts - 14 * 86400)
    hi = bisect_right(times, entry_ts)
    if hi - lo < 24:
        return 0.22
    sampled: list[tuple[int, float]] = []
    last_ts = -1
    for i in range(lo, hi):
        t_val = times[i]
        if last_ts < 0 or t_val - last_ts >= 3600:
            sampled.append((t_val, prices[i]))
            last_ts = t_val
    if len(sampled) < 12:
        return 0.22
    sq_sum = 0.0
    dt_years_sum = 0.0
    for i in range(1, len(sampled)):
        t0, p0 = sampled[i - 1]
        t1, p1 = sampled[i]
        dt = t1 - t0
        if p0 > 0 and p1 > 0 and 0 < dt <= 4 * 3600:
            r = log(p1 / p0)
            sq_sum += r * r
            dt_years_sum += dt / (365.25 * 86400.0)
    if dt_years_sum <= 0:
        return 0.22
    rv = sqrt(sq_sum / dt_years_sum)
    return max(0.12, min(0.75, rv * 1.10))


def _synthesize_pair_candles(
    expiry_day: date,
    expiry_ts: int,
    spot_entry: float,
    entry_ts: int,
    exit_ts: int,
    spot_times: list[int],
    spot_prices: list[float],
) -> tuple[int, str, str, dict[int, float], dict[int, float]] | None:
    """Synthesize ATM Call + Put 5m mark series via Black-Scholes when Delta Exchange had no listed XAUT options."""
    exp_tag = expiry_day.strftime("%d%m%y")
    strike = int(round(spot_entry / XAUT_STRIKE_STEP) * XAUT_STRIKE_STEP)
    iv = _realized_iv(spot_times, spot_prices, entry_ts)
    ce_sym = f"C-XAUT-{strike}-{exp_tag}"
    pe_sym = f"P-XAUT-{strike}-{exp_tag}"

    lo = bisect_left(spot_times, entry_ts - 900)
    hi = bisect_right(spot_times, exit_ts + 300)
    ce_map: dict[int, float] = {}
    pe_map: dict[int, float] = {}

    for i in range(lo, hi):
        t_val = spot_times[i]
        s_val = spot_prices[i]
        if s_val <= 0:
            continue
        t_years = max(0.0, (expiry_ts - t_val) / (365.25 * 86400.0))
        c_px, p_px = _bs_call_put(s_val, strike, t_years, iv)
        ce_map[t_val] = round(c_px, 4)
        pe_map[t_val] = round(p_px, 4)

    if entry_ts not in ce_map:
        t_years = max(0.0, (expiry_ts - entry_ts) / (365.25 * 86400.0))
        c_px, p_px = _bs_call_put(spot_entry, strike, t_years, iv)
        ce_map[entry_ts] = round(c_px, 4)
        pe_map[entry_ts] = round(p_px, 4)

    if not ce_map or not pe_map:
        return None
    return strike, ce_sym, pe_sym, ce_map, pe_map


async def _find_pair_candles(
    expiry_day: date,
    spot_entry: float,
    start_ts: int,
    end_ts: int,
    resolution: str,
) -> tuple[int, str, str, dict[int, float], dict[int, float]] | None:
    """Resolve listed XAUT ATM Call + Put candle series from Delta Exchange `/v2/history/candles`."""
    exp_tag = expiry_day.strftime("%d%m%y")
    atm = int(round(spot_entry / XAUT_STRIKE_STEP) * XAUT_STRIKE_STEP)
    candidates = [atm, atm - XAUT_STRIKE_STEP, atm + XAUT_STRIKE_STEP, atm - 2 * XAUT_STRIKE_STEP, atm + 2 * XAUT_STRIKE_STEP]

    for strike in candidates:
        ce_sym = f"C-XAUT-{strike}-{exp_tag}"
        pe_sym = f"P-XAUT-{strike}-{exp_tag}"
        ce_bars, pe_bars = await asyncio.gather(
            public_history_candles(f"MARK:{ce_sym}", resolution, start_ts - 3600, end_ts + 300),
            public_history_candles(f"MARK:{pe_sym}", resolution, start_ts - 3600, end_ts + 300),
        )
        ce_map = {int(b["time"]): float(b["close"]) for b in ce_bars if b.get("close") is not None and float(b["close"]) >= 0}
        pe_map = {int(b["time"]): float(b["close"]) for b in pe_bars if b.get("close") is not None and float(b["close"]) >= 0}
        if ce_map and pe_map:
            return strike, ce_sym, pe_sym, ce_map, pe_map
    return None


def _bar_price_at(price_map: dict[int, float], sorted_ts: list[int], target_ts: int) -> float | None:
    if target_ts in price_map:
        return price_map[target_ts]
    idx = bisect_right(sorted_ts, target_ts) - 1
    if idx >= 0 and target_ts - sorted_ts[idx] <= 3600:
        return price_map[sorted_ts[idx]]
    return None


def _resolve_threshold_usd(value: float, unit: str, combined_entry_pts: float, lots: int) -> float:
    scale = lots * XAUT_CONTRACT_VALUE
    if unit == "percent":
        return round(combined_entry_pts * (value / 100.0) * scale, 4)
    if unit == "points":
        return round(value * scale, 4)
    return round(value, 4)


def _roundtrip_fee_usd(spot: float, ce_entry: float, pe_entry: float, ce_exit: float, pe_exit: float, lots: int, fee_bps: float) -> float:
    rate = (fee_bps / 10_000.0) if fee_bps > 0 else DEFAULT_OPTION_TAKER_FEE_RATE
    scale = lots * XAUT_CONTRACT_VALUE
    total = 0.0
    for px in (ce_entry, pe_entry, ce_exit, pe_exit):
        if px <= 0:
            continue
        cap = px * OPTION_FEE_PREMIUM_CAP
        fee = min(spot * rate, cap) if spot > 0 else cap
        total += fee * (1 + GST_ON_FEES) * scale
    return round(total, 4)


async def _simulate_one_session(
    day: date,
    cfg: GoldOptionsStraddleConfig,
    spot_times: list[int],
    spot_prices: list[float],
    resolution: str,
    now_ist: datetime,
) -> dict[str, Any]:
    expiry_day, entry_dt, exit_dt, expiry_dt = _session_schedule(day, cfg)
    if exit_dt > now_ist:
        return {"status": "skipped", "date": day.isoformat(), "reason": "unsettled_session"}

    entry_ts = int(entry_dt.timestamp())
    exit_ts = int(exit_dt.timestamp())
    expiry_ts = int(expiry_dt.timestamp())

    spot_entry = _spot_at(spot_times, spot_prices, entry_ts)
    if spot_entry is None or spot_entry <= 0:
        return {"status": "skipped", "date": day.isoformat(), "reason": "no_spot_data"}

    move_pct = _spot_move_pct_before(spot_times, spot_prices, entry_ts)
    if cfg.sideways_filter_enabled and move_pct > cfg.max_spot_move_pct:
        return {"status": "skipped", "date": day.isoformat(), "reason": f"trending ({move_pct:.2f}%)"}

    found = None
    pricing_source = "delta_api"
    if expiry_day >= XAUT_OPTIONS_FIRST_EXPIRY_DATE:
        found = await _find_pair_candles(expiry_day, spot_entry, entry_ts, exit_ts, resolution)
    if found is None and cfg.include_simulated:
        found = _synthesize_pair_candles(expiry_day, expiry_ts, spot_entry, entry_ts, exit_ts, spot_times, spot_prices)
        pricing_source = "bs_simulated"
    if found is None:
        return {"status": "skipped", "date": day.isoformat(), "reason": "no_option_candles"}

    strike, ce_sym, pe_sym, ce_map, pe_map = found
    ce_times = sorted(ce_map)
    pe_times = sorted(pe_map)

    ce_entry = _bar_price_at(ce_map, ce_times, entry_ts)
    pe_entry = _bar_price_at(pe_map, pe_times, entry_ts)
    if ce_entry is None or pe_entry is None or (ce_entry + pe_entry) <= 0:
        return {"status": "skipped", "date": day.isoformat(), "reason": "missing_entry_quote"}

    combined_entry_pts = ce_entry + pe_entry
    scale = cfg.lots_per_leg * XAUT_CONTRACT_VALUE
    hard_sl_usd = _resolve_threshold_usd(cfg.sl_value, cfg.sl_unit, combined_entry_pts, cfg.lots_per_leg)
    hard_tp_usd = _resolve_threshold_usd(cfg.tp_value, cfg.tp_unit, combined_entry_pts, cfg.lots_per_leg)
    be_act_usd = (
        round(hard_tp_usd * (cfg.breakeven_activation_usd / 100.0), 4)
        if cfg.breakeven_activation_unit == "percent"
        else cfg.breakeven_activation_usd
    )
    tr_act_usd = (
        round(hard_tp_usd * (cfg.trailing_activation_usd / 100.0), 4)
        if cfg.trailing_activation_unit == "percent"
        else cfg.trailing_activation_usd
    )

    grid_ts = sorted({t for t in set(ce_times) | set(pe_times) if entry_ts < t <= exit_ts})
    if exit_ts not in grid_ts:
        grid_ts.append(exit_ts)

    peak_pnl_usd: float | None = 0.0
    exit_reason = "scheduled_exit"
    final_ts = exit_ts
    ce_exit = ce_entry
    pe_exit = pe_entry
    timeline: list[dict[str, Any]] = [
        {
            "time_ist": datetime.fromtimestamp(entry_ts, IST).isoformat(timespec="minutes"),
            "btc_spot": round(spot_entry, 2),
            "call_price": round(ce_entry, 4),
            "put_price": round(pe_entry, 4),
            "combined_premium": round(combined_entry_pts, 4),
            "pnl_usd": 0.0,
            "net_pnl_usd": 0.0,
            "fees_usd": 0.0,
            "sl_usd": round(-hard_sl_usd, 2) if hard_sl_usd > 0 else None,
            "sl_rule": "hard_sl" if hard_sl_usd > 0 else None,
            "status": "entry",
        }
    ]

    for t in grid_ts:
        if t == expiry_ts:
            spot_exp = _spot_at(spot_times, spot_prices, expiry_ts)
            if spot_exp is not None and spot_exp > 0:
                c_val = max(0.0, spot_exp - strike)
                p_val = max(0.0, strike - spot_exp)
            else:
                c_val = _bar_price_at(ce_map, ce_times, t)
                p_val = _bar_price_at(pe_map, pe_times, t)
        else:
            c_val = _bar_price_at(ce_map, ce_times, t)
            p_val = _bar_price_at(pe_map, pe_times, t)
        if c_val is None or p_val is None:
            continue

        cur_comb = c_val + p_val
        gross_usd = (combined_entry_pts - cur_comb) * scale
        est_fees = _roundtrip_fee_usd(spot_entry, ce_entry, pe_entry, c_val, p_val, cfg.lots_per_leg, cfg.fee_bps)
        tr_off_usd = (
            round(max(0.0, max(peak_pnl_usd or 0.0, gross_usd)) * (abs(cfg.trailing_offset_usd) / 100.0), 4)
            if cfg.trailing_offset_unit == "percent"
            else cfg.trailing_offset_usd
        )
        decision = evaluate_trailing_stop_loss(
            trailing_enabled=cfg.trailing_sl_enabled,
            activate_usd=tr_act_usd,
            offset_usd=tr_off_usd,
            hard_sl_usd=hard_sl_usd,
            hard_tp_usd=hard_tp_usd,
            peak_pnl_usd=peak_pnl_usd,
            current_pnl_usd=gross_usd,
            breakeven_enabled=cfg.breakeven_enabled,
            breakeven_activate_usd=be_act_usd,
            breakeven_buffer_usd=cfg.breakeven_buffer_usd,
            estimated_fees_usd=est_fees,
            disable_tp_on_trailing=cfg.disable_tp_on_trailing,
        )
        peak_pnl_usd = decision["peak_pnl_usd"]
        action = decision["action"]

        status_label = "open"
        if action == "close_sl":
            exit_reason = "stop_loss"
            status_label = "stop_loss"
        elif action == "close_tp":
            exit_reason = "take_profit"
            status_label = "take_profit"
        elif action == "close_trailing_sl":
            exit_reason = "trailing_stop_loss" if decision.get("active_rule") == "trailing" else "breakeven_stop"
            status_label = exit_reason
        elif decision["floor_pnl_usd"] is not None:
            status_label = "trailing" if decision.get("active_rule") == "trailing" else "breakeven"

        floor_gross = decision["floor_pnl_usd"]
        sl_gross = (
            round(float(floor_gross), 2)
            if floor_gross is not None
            else (round(-hard_sl_usd, 2) if hard_sl_usd > 0 else None)
        )
        spot_now = _spot_at(spot_times, spot_prices, t)
        timeline.append(
            {
                "time_ist": datetime.fromtimestamp(t, IST).isoformat(timespec="minutes"),
                "btc_spot": round(spot_now, 2) if spot_now else None,
                "call_price": round(c_val, 4),
                "put_price": round(p_val, 4),
                "combined_premium": round(cur_comb, 4),
                "pnl_usd": round(gross_usd, 2),
                "net_pnl_usd": round(gross_usd - est_fees, 2),
                "fees_usd": round(est_fees, 2),
                "sl_usd": sl_gross,
                "sl_rule": decision.get("active_rule") or ("hard_sl" if hard_sl_usd > 0 else None),
                "status": "scheduled_exit" if (t == grid_ts[-1] and action == "hold") else status_label,
            }
        )
        final_ts = t
        ce_exit = c_val
        pe_exit = p_val
        if action != "hold":
            break

    slippage_usd = round(cfg.slippage_points * 2 * scale, 4) if cfg.slippage_points > 0 else 0.0
    spot_exit = _spot_at(spot_times, spot_prices, final_ts) or spot_entry
    gross_usd = round((combined_entry_pts - (ce_exit + pe_exit)) * scale, 2)
    fees_usd = _roundtrip_fee_usd(spot_entry, ce_entry, pe_entry, ce_exit, pe_exit, cfg.lots_per_leg, cfg.fee_bps)
    costs_usd = round(fees_usd + slippage_usd, 2)
    net_usd = round(gross_usd - costs_usd, 2)
    ret_pct = round((net_usd / cfg.initial_capital_usd) * 100.0, 2) if cfg.initial_capital_usd > 0 else 0.0
    holding_mins = max(1, int((final_ts - entry_ts) // 60))

    return {
        "status": "traded",
        "trade": {
            "date": day.isoformat(),
            "strike": str(strike),
            "spot_at_entry": f"{spot_entry:.2f}",
            "spot_at_exit": f"{spot_exit:.2f}",
            "holding_minutes": holding_mins,
            "exit_reason": exit_reason,
            "ce": {
                "symbol": ce_sym,
                "entry_ist": datetime.fromtimestamp(entry_ts, IST).isoformat(timespec="minutes"),
                "entry_price": f"{ce_entry:.4f}",
                "exit_ist": datetime.fromtimestamp(final_ts, IST).isoformat(timespec="minutes"),
                "exit_price": f"{ce_exit:.4f}",
            },
            "pe": {
                "symbol": pe_sym,
                "entry_ist": datetime.fromtimestamp(entry_ts, IST).isoformat(timespec="minutes"),
                "entry_price": f"{pe_entry:.4f}",
                "exit_ist": datetime.fromtimestamp(final_ts, IST).isoformat(timespec="minutes"),
                "exit_price": f"{pe_exit:.4f}",
            },
            "combined_entry_price_usd": f"{combined_entry_pts:.4f}",
            "initial_sl_usd": round(-hard_sl_usd, 2) if hard_sl_usd > 0 else None,
            "gross_pnl_usd": f"{gross_usd:.2f}",
            "costs_usd": f"{costs_usd:.2f}",
            "net_pnl_usd": f"{net_usd:.2f}",
            "gross_pnl_inr": f"{gross_usd * INR_PER_USD:.2f}",
            "net_pnl_inr": f"{net_usd * INR_PER_USD:.2f}",
            "return_pct": f"{ret_pct:.2f}",
            "pricing_source": pricing_source,
            "timeline": timeline,
        },
    }


async def run_gold_options_straddle_backtest(cfg: GoldOptionsStraddleConfig) -> dict[str, Any]:
    """Replay XAUT ATM short straddles across real Delta Exchange historical option + spot candles."""
    span_days = max(1, (cfg.end_date - cfg.start_date).days + 1)
    resolution = "1m" if span_days <= 5 else "5m"
    now_ist = datetime.now(IST)

    spot_start = int((datetime.combine(cfg.start_date, time.min, IST) - timedelta(days=15)).timestamp())
    spot_end = int(min(now_ist, datetime.combine(cfg.end_date + timedelta(days=2), time.min, IST)).timestamp())
    spot_times, spot_prices = await _fetch_spot_series(spot_start, spot_end, resolution=resolution)

    sem = asyncio.Semaphore(10)
    candidate_days = [
        cfg.start_date + timedelta(days=offset)
        for offset in range(span_days)
        if (cfg.start_date + timedelta(days=offset)).weekday() in cfg.weekdays
    ]

    async def _run_day(d: date):
        async with sem:
            return await _simulate_one_session(d, cfg, spot_times, spot_prices, resolution, now_ist)

    day_results = await asyncio.gather(*(_run_day(d) for d in candidate_days))

    trades: list[dict[str, Any]] = []
    skipped: list[dict[str, str]] = []
    equity_curve: list[dict[str, Any]] = []
    cum_net = 0.0
    cum_gross = 0.0
    peak_eq = 0.0
    max_dd = 0.0
    wins = losses = 0
    exit_counts: dict[str, int] = {}

    for item in sorted(day_results, key=lambda x: x["trade"]["date"] if x["status"] == "traded" else x["date"]):
        if item["status"] != "traded":
            skipped.append({"date": item["date"], "reason": item["reason"]})
            continue
        t = item["trade"]
        net_val = float(t["net_pnl_usd"])
        gross_val = float(t["gross_pnl_usd"])
        cum_net = round(cum_net + net_val, 2)
        cum_gross = round(cum_gross + gross_val, 2)
        peak_eq = max(peak_eq, cum_net)
        max_dd = min(max_dd, cum_net - peak_eq)
        t["cumulative_net_pnl_usd"] = f"{cum_net:.2f}"
        t["cumulative_pnl_inr"] = f"{cum_net * INR_PER_USD:.2f}"
        trades.append(t)
        equity_curve.append(
            {
                "date": t["date"],
                "pnl_usd": net_val,
                "cumulative_pnl_usd": cum_net,
                "equity_usd": round(cfg.initial_capital_usd + cum_net, 2),
            }
        )
        if net_val > 0:
            wins += 1
        elif net_val < 0:
            losses += 1
        reason = t["exit_reason"]
        exit_counts[reason] = exit_counts.get(reason, 0) + 1

    net_pnls = [float(t["net_pnl_usd"]) for t in trades]
    sharpe = None
    if len(net_pnls) >= 2:
        mean = sum(net_pnls) / len(net_pnls)
        var = sum((x - mean) ** 2 for x in net_pnls) / (len(net_pnls) - 1)
        std = sqrt(var) if var > 0 else 0.0
        if std > 0:
            sharpe = round((mean / std) * sqrt(252), 2)

    ending_eq = round(cfg.initial_capital_usd + cum_net, 2)
    cap_ret = round((cum_net / cfg.initial_capital_usd) * 100.0, 2) if cfg.initial_capital_usd > 0 else 0.0

    real_sessions = sum(1 for t in trades if t.get("pricing_source") == "delta_api")
    simulated_sessions = sum(1 for t in trades if t.get("pricing_source") == "bs_simulated")

    return {
        "symbol": "XAUT",
        "resolution": resolution,
        "settlement_ist": "21:30 IST",
        "requested_sessions": len(candidate_days),
        "traded_sessions": len(trades),
        "real_sessions": real_sessions,
        "simulated_sessions": simulated_sessions,
        "skipped_sessions": len(skipped),
        "skipped_dates": skipped,
        "initial_capital_usd": cfg.initial_capital_usd,
        "ending_equity_usd": ending_eq,
        "capital_return_pct": f"{cap_ret:.2f}",
        "gross_pnl_usd": f"{cum_gross:.2f}",
        "net_pnl_usd": f"{cum_net:.2f}",
        "gross_pnl_inr": f"{cum_gross * INR_PER_USD:.2f}",
        "net_pnl_inr": f"{cum_net * INR_PER_USD:.2f}",
        "max_drawdown_usd": f"{max_dd:.2f}",
        "win_rate_pct": round((wins / len(trades)) * 100.0, 1) if trades else None,
        "wins": wins,
        "losses": losses,
        "sharpe_ratio": sharpe,
        "exit_counts": exit_counts,
        "equity_curve": equity_curve,
        "trades": trades,
    }


async def get_gold_options_straddle_dates() -> dict[str, Any]:
    """Return live Delta XAUT option status + recommended straddle test range."""
    today = datetime.now(IST).date()
    tickers, spot = await asyncio.gather(public_option_tickers("XAUT"), public_xaut_spot())
    min_date = _local_spot_min_date()
    return {
        "symbol": "XAUT",
        "start_date": min_date or XAUT_OPTIONS_FIRST_EXPIRY_DATE.isoformat(),
        "min_date": min_date or XAUT_OPTIONS_FIRST_EXPIRY_DATE.isoformat(),
        "options_min_date": XAUT_OPTIONS_FIRST_EXPIRY_DATE.isoformat(),
        "end_date": today.isoformat(),
        "settlement_ist": "21:30 IST",
        "live_contracts": len(tickers),
        "spot_usd": round(spot, 2) if spot else None,
    }
