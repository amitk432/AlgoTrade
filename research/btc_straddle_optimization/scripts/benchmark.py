"""Phase 0: Run exact baseline via authoritative btc_straddle.summarize_inr & benchmark speed."""
from __future__ import annotations

import asyncio
import json
import sys
import time as pytime
from datetime import date, time
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

from app.backtesting.btc_straddle import INR_PER_USD, summarize_inr  # noqa: E402
from app.services.tick_preflight import straddle_session_coverage, timed_windows  # noqa: E402
from app.strategies.btc_atm_straddle import PremiumThreshold, StraddleRules, exit_limit_points  # noqa: E402

OUT_DIR = Path(__file__).resolve().parents[1] / "results" / "baseline_results"


def _run_one(
    name: str,
    *,
    be_enabled: bool,
    trail_enabled: bool,
    fee_bps: Decimal = Decimal(0),
    slippage_points: Decimal = Decimal(0),
) -> dict:
    lot_size = 100
    rules = StraddleRules(
        entry_time=time(22, 0),
        exit_time=None,
        stop_loss=PremiumThreshold(unit="percent", value=Decimal(50)),
        take_profit=PremiumThreshold(unit="percent", value=Decimal(50)),
        breakeven_enabled=be_enabled,
        breakeven_activation_points=exit_limit_points(lot_size, Decimal(12)) if be_enabled else Decimal(0),
        breakeven_buffer_points=exit_limit_points(lot_size, Decimal(1)) if be_enabled else Decimal(0),
        trailing_sl_enabled=trail_enabled,
        trailing_activation_points=exit_limit_points(lot_size, Decimal(15)) if trail_enabled else Decimal(0),
        trailing_offset_points=exit_limit_points(lot_size, Decimal(4)) if trail_enabled else Decimal(0),
        fee_bps=fee_bps,
        slippage_points=slippage_points,
    )
    start_d = date(2020, 2, 4)
    end_d = date(2026, 11, 28)
    t0 = pytime.perf_counter()
    windows = timed_windows(start_d, end_d, rules, set(range(7)))
    excluded, note = straddle_session_coverage(windows)
    res = asyncio.run(
        summarize_inr(
            start_d,
            end_d,
            time(22, 0),
            rules,
            lot_size,
            weekdays=set(range(7)),
            initial_capital_usd=Decimal(100),
            excluded_dates=excluded,
            rebalance_on_imbalance=False,
            fee_bps=fee_bps,
            slippage_points=slippage_points,
        )
    )
    elapsed = round(pytime.perf_counter() - t0, 2)
    pnl_inr = float(res.get("net_pnl_inr") or res.get("gross_pnl_inr") or 0.0)
    dd_inr = float(res.get("net_drawdown_inr") or res.get("max_drawdown_inr") or 0.0)
    summary = {
        "name": name,
        "elapsed_sec": elapsed,
        "requested_sessions": res["requested_sessions"],
        "traded_sessions": res["traded_sessions"],
        "excluded_count": len(excluded),
        "gross_pnl_usd": round(float(res["gross_pnl_inr"]) / float(INR_PER_USD), 2),
        "net_pnl_usd": round(pnl_inr / float(INR_PER_USD), 2),
        "max_drawdown_usd": round(dd_inr / float(INR_PER_USD), 2),
        "capital_return_pct": float(res["capital_return_pct"]),
        "sharpe_ratio": res.get("sharpe_ratio"),
        "stop_loss_exits": res.get("stop_loss_exits", 0),
        "take_profit_exits": res.get("take_profit_exits", 0),
        "breakeven_exits": res.get("breakeven_exits", 0),
        "trailing_sl_exits": res.get("trailing_sl_exits", 0),
        "scheduled_exits": res.get("scheduled_exits", 0),
        "data_sources": res.get("data_sources"),
    }
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / f"{name}.json").write_text(json.dumps(res, indent=2))
    return summary


def main() -> None:
    runs = [
        _run_one("baseline_ui_gross", be_enabled=True, trail_enabled=True),
        _run_one("baseline_no_prot_gross", be_enabled=False, trail_enabled=False),
        _run_one("baseline_be_only_gross", be_enabled=True, trail_enabled=False),
        _run_one("baseline_trail_only_gross", be_enabled=False, trail_enabled=True),
        _run_one("baseline_ui_base_costs", be_enabled=True, trail_enabled=True, fee_bps=Decimal("3"), slippage_points=Decimal("10")),
    ]
    (OUT_DIR / "baseline_summary.json").write_text(json.dumps(runs, indent=2))
    print(json.dumps(runs, indent=2))


if __name__ == "__main__":
    main()
