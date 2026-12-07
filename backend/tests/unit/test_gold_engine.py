"""Gold engine: hand-computed ledger fixtures, conservative fill rules, causality and indicator values."""

from datetime import UTC, datetime
from decimal import Decimal

import pytest

from app.gold import indicators as ind
from app.gold.bars import aggregate
from app.gold.engine import run_backtest
from app.gold.instruments import InstrumentSpec
from app.gold.metrics import max_drawdown, summarize
from app.gold.strategy import StrategySpec, compute_signals

T0 = 1_780_000_020 - 1_780_000_020 % 86400  # a UTC midnight
INST = InstrumentSpec(
    symbol="XAUTUSD", product_id=131253, description="t", contract_type="perpetual_futures", notional_type="vanilla",
    is_quanto=False, underlying="XAUT", quoting="USD", settling="USD", contract_value=Decimal("0.001"),
    tick_size=Decimal("0.01"), maker_fee_rate=Decimal("0.0001"), taker_fee_rate=Decimal("0.0001"),
    default_leverage=Decimal(100), initial_margin_pct=Decimal(1), maintenance_margin_pct=Decimal("0.5"),
    position_size_limit=52000, price_band_pct=Decimal(10), funding_method="mark_price", spot_index=".DEXAUTUSD",
    launch_time=datetime(2026, 4, 17, tzinfo=UTC), state="live", trading_status="operational",
    retrieved_at=datetime.now(UTC), source="test",
)
FREE = {"half_spread_ticks": 0, "slippage_ticks": 0, "latency_s": 0, "funding": "none"}


def candles(ohlc):
    return [(T0 + 60 * i, o, h, lo, c, 1.0) for i, (o, h, lo, c) in enumerate(ohlc)]


def spec(**kw):
    base = {"template": "buy_hold", "signal_tf_min": 1, "sizing": {"mode": "fixed_contracts", "value": 10},
            "stop": {"kind": "none"}, "costs": FREE}
    return StrategySpec(**{**base, **kw})


def run(s, rows):
    return run_backtest(s, INST, rows, None, None, T0, rows[-1][0] + 60)


def fee(px):
    return Decimal(10) * Decimal("0.001") * Decimal(str(px)) * Decimal("0.0001") * Decimal("1.18")


def test_golden_ledger_buy_hold():
    rows = candles([(100, 101, 99, 100), (100, 103, 100, 102), (102, 106, 101, 105)])
    res = run(spec(), rows)
    (t,) = res.trades
    # signal on bar 0 (known at T0+60) fills at the open of the next candle; closes at the last close
    assert (t.entry_price, t.exit_price, t.reason) == (Decimal(100), Decimal(105), "end_of_data")
    assert t.gross == Decimal("0.050")  # 10 contracts * 0.001 XAUT * $5
    assert t.fees == fee(100) + fee(105)
    assert Decimal(str(res.final_equity)) == Decimal(1000) + t.gross - t.fees
    assert summarize(res)["trades"] == 1


def test_stop_fills_at_stop_or_worse_on_gap():
    s = spec(stop={"kind": "points", "value": 5})
    hit = run(s, candles([(100, 100, 100, 100), (100, 100, 99, 99), (99, 99, 94, 96), (96, 96, 96, 96)]))
    assert (hit.trades[0].exit_price, hit.trades[0].reason) == (Decimal(95), "stop")
    gap = run(s, candles([(100, 100, 100, 100), (100, 100, 99, 99), (90, 91, 89, 90), (90, 90, 90, 90)]))
    assert (gap.trades[0].exit_price, gap.trades[0].reason) == (Decimal(90), "stop_gap")


def test_same_candle_stop_and_target_takes_stop_and_target_needs_trade_through():
    s = spec(stop={"kind": "points", "value": 5}, target={"kind": "points", "value": 5})
    both = run(s, candles([(100, 100, 100, 100), (100, 100, 100, 100), (100, 106, 94, 100), (100, 100, 100, 100)]))
    assert both.trades[0].reason == "stop" and both.ambiguous == 1
    touch = run(s, candles([(100, 100, 100, 100), (100, 100, 100, 100), (100, 105, 100, 104), (104, 104, 104, 104)]))
    assert touch.trades[0].reason == "end_of_data"  # touching 105 exactly is not a fill
    through = run(s, candles([(100, 100, 100, 100), (100, 100, 100, 100), (100, 105.01, 100, 104), (104,) * 4]))
    assert (through.trades[0].reason, through.trades[0].exit_price) == ("target", Decimal(105))


def test_costs_are_adverse():
    rows = candles([(100, 100, 100, 100), (100, 100, 100, 100), (100, 100, 100, 100)])
    res = run(spec(costs={**FREE, "half_spread_ticks": 1, "slippage_ticks": 1}), rows)
    t = res.trades[0]
    assert t.entry_price == Decimal("100.02") and t.exit_price == Decimal("99.98") and t.net < 0


def test_signals_are_prefix_invariant():
    import math
    rows = [(T0 + 60 * i, p, p + 1, p - 1, p + 0.5, 1.0) for i, p in
            enumerate(100 + 5 * math.sin(i / 7) + i * 0.01 for i in range(600))]
    s = StrategySpec(template="ema_cross", params={"fast": 5, "slow": 20}, signal_tf_min=5)
    full = compute_signals(s, aggregate(rows, 5))
    part = compute_signals(s, aggregate(rows[:300], 5))
    n = len(part.long_entry)
    assert full.long_entry[:n] == part.long_entry and full.short_entry[:n] == part.short_entry
    assert any(full.long_entry)


def test_indicator_values_by_hand():
    x = [1.0, 2, 3, 4, 5]
    assert ind.sma(x, 3) == [None, None, 2.0, 3.0, 4.0]
    assert ind.ema(x, 3) == [None, None, 2.0, 3.0, 4.0]  # SMA seed, alpha 0.5 on a linear series
    r = ind.rsi([1.0, 2, 3, 2, 3, 4], 2)
    assert r[2] == 100.0 and r[3] == pytest.approx(100 - 100 / (1 + 0.5 / 0.5))
    up, lo = ind.donchian([1.0, 3, 2, 5], [0.0, 1, 1, 2], 2)
    assert up == [None, None, 3, 3] and lo == [None, None, 0, 1]  # prior two bars only


def test_max_drawdown():
    assert max_drawdown([100, 120, 90, 130, 117]) == (pytest.approx(0.25), 1)


def test_funding_accrues_per_4h_interval_long_pays_positive():
    rows = candles([(100, 100, 100, 100)] * 242)
    funding = [(T0, 0.005, 0.005, 0.005, 0.005, None)]  # 0.005 % per 4h interval
    s = spec(costs={**FREE, "funding": "estimated"})
    res = run_backtest(s, INST, rows, None, funding, T0, rows[-1][0] + 60)
    t = res.trades[0]
    minutes = res.exposure_minutes  # held from candle 1 through the last candle
    notional = 10 * 0.001 * 100
    assert float(t.funding) == pytest.approx(notional * 0.005 / 100 / 240 * minutes)
    assert t.funding > 0  # long pays when the rate is positive


def test_trailing_tightens_from_next_candle_and_breakeven_covers_costs():
    trail = spec(stop={"kind": "points", "value": 5}, trailing={"kind": "points", "value": 2})
    # entry 100 at candle 1 open; candle 1 high 104 -> trail 102 from candle 2; candle 2 dips to 101.5 -> exit 102
    res = run(trail, candles([(100, 100, 100, 100), (100, 104, 99.5, 103), (103, 103, 101.5, 102), (102,) * 4]))
    assert (res.trades[0].exit_price, res.trades[0].reason) == (Decimal(102), "stop")
    be = spec(stop={"kind": "points", "value": 5}, breakeven_r=0.5)
    # +3 favourable (>= 0.5R = 2.5) -> stop to entry + round-trip fees (0.0236 -> 100.02 on the tick)
    res = run(be, candles([(100, 100, 100, 100), (100, 103, 100, 102), (102, 102, 99, 99), (99,) * 4]))
    assert (res.trades[0].exit_price, res.trades[0].reason) == (Decimal("100.02"), "stop")


def test_regime_breakdown_labels_from_prior_completed_day():
    from types import SimpleNamespace

    from app.gold.bars import Bar
    from app.gold.metrics import regime_breakdown

    day = 86400
    # 40 days of steady uptrend -> ADX high; trades on day 39 are labelled from day 38's completed bar.
    bars = [Bar(i * day, (i + 1) * day, 100 + i, 101 + i, 99.5 + i, 100.8 + i, 1, 1440) for i in range(40)]
    trades = [SimpleNamespace(entry_time=39 * day + 60, net=Decimal(2)),
              SimpleNamespace(entry_time=39 * day + 120, net=Decimal(-1)),
              SimpleNamespace(entry_time=60, net=Decimal(5))]  # day 0: no completed bar yet
    out = {r["regime"]: r for r in regime_breakdown(trades, bars)}
    assert out["Unclassified (warm-up)"]["trades"] == 1
    trending = [r for k, r in out.items() if k.startswith("Trending")]
    assert len(trending) == 1 and trending[0]["trades"] == 2 and trending[0]["net_pnl_usd"] == 1.0
    assert trending[0]["win_rate_pct"] == 50.0
