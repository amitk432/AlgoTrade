import asyncio
from datetime import UTC, date, datetime, time
from types import SimpleNamespace

from app.backtesting.gold_options_straddle import (
    GoldOptionsStraddleConfig,
    run_gold_options_straddle_backtest,
)
from app.models.algo_models import AlgoStrategy
from app.schemas.algo_schemas import AlgoStrategyPayload
from app.services import algo_engine, portfolio_services


class _FakeDb:
    def __init__(self) -> None:
        self.added: list[object] = []

    def add(self, obj: object) -> None:
        self.added.append(obj)

    async def scalar(self, *_args, **_kwargs):
        return None

    async def flush(self) -> None:
        return None


def test_gold_options_settlement_clock_and_schema():
    payload = AlgoStrategyPayload(name="Gold Straddle", symbol="XAUT", execution_mode="live")
    assert payload.strategy_type == "xaut_atm_straddle"
    assert algo_engine.settlement_utc_for("XAUT") == time(16, 0)
    assert algo_engine.settlement_utc_for("BTC") == time(12, 0)
    assert portfolio_services._symbol_settlement_utc("C-XAUT-3730-071226") == time(16, 0)
    assert portfolio_services._symbol_settlement_utc("C-BTC-90000-071226") == time(12, 0)

    tickers = [
        {"symbol": "C-XAUT-3730-071226", "product_id": 101, "strike_price": "3730", "mark_price": "18.5", "spot_price": "3728"},
        {"symbol": "P-XAUT-3730-071226", "product_id": 102, "strike_price": "3730", "mark_price": "19.5", "spot_price": "3728"},
    ]
    # At 15:55 UTC (within 10m of 16:00 UTC settlement), same-day expiry is excluded cleanly.
    assert algo_engine._target_expiry(tickers, "daily", datetime(2026, 12, 7, 15, 55, tzinfo=UTC), asset="XAUT") is None
    # At 15:00 UTC (60m before 16:00 UTC settlement), same-day XAUT expiry is picked.
    picked = algo_engine._pick_atm_straddle(tickers, 3728.0, "daily", datetime(2026, 12, 7, 15, 0, tzinfo=UTC), asset="XAUT")
    assert picked is not None
    assert picked[0]["symbol"] == "C-XAUT-3730-071226"
    assert picked[1]["symbol"] == "P-XAUT-3730-071226"
    assert picked[2] == 38.0


def test_gold_options_algo_paper_cycle(monkeypatch):
    fake_tickers = [
        {
            "symbol": "C-XAUT-3730-281230",
            "product_id": 169790,
            "strike_price": "3730",
            "mark_price": "20.0",
            "spot_price": "3729.0",
            "contract_value": "0.001",
            "quotes": {"best_bid": "19.5", "best_ask": "20.5"},
        },
        {
            "symbol": "P-XAUT-3730-281230",
            "product_id": 169791,
            "strike_price": "3730",
            "mark_price": "21.0",
            "spot_price": "3729.0",
            "contract_value": "0.001",
            "quotes": {"best_bid": "20.5", "best_ask": "21.5"},
        },
    ]

    async def _fake_tickers(asset: str = "BTC", **_kw):
        return fake_tickers if asset == "XAUT" else []

    async def _fake_move(_sym: str, **_kw):
        return 0.4

    monkeypatch.setattr(algo_engine, "public_option_tickers", _fake_tickers)
    monkeypatch.setattr(algo_engine, "public_spot_history_move_pct", _fake_move)

    async def _max_lev(_symbol):
        return 100  # XAUT options: 1% initial margin

    monkeypatch.setattr(algo_engine, "public_max_leverage", _max_lev)

    algo = AlgoStrategy(
        id=1,
        owner_key="operator",
        name="Gold XAUT Paper Test",
        strategy_type="xaut_atm_straddle",
        is_active=True,
        execution_mode="paper",
        symbol="XAUT",
        expiry_mode="daily",
        entry_time_ist="22:00",
        exit_time_ist="21:15",
        exit_next_day=True,
        active_days_json="[0,1,2,3,4,5,6]",
        lots_per_leg=100,
        leverage=100,
        margin_mode="portfolio",
        sideways_filter_enabled=True,
        max_spot_move_pct=1.2,
        min_combined_premium_usd=0.0,
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        trailing_sl_enabled=True,
        trailing_sl_activate_usd=20.0,
        trailing_activate_unit="usd",
        trailing_sl_offset_usd=10.0,
        trailing_offset_unit="usd",
        breakeven_enabled=False,
        move_sl_to_breakeven_usd=10.0,
        breakeven_unit="usd",
        breakeven_buffer_usd=1.0,
        total_runs=0,
        total_pnl_usd=0.0,
    )
    db = _FakeDb()
    account = SimpleNamespace(id=1, default_capital_usd="1000")
    res = asyncio.run(algo_engine.evaluate_algo_cycle(db, algo, account, force_check=True))
    assert res["status"] == "entered"
    assert "XAUT" in res["message"]
    assert any(getattr(x, "call_symbol", None) == "C-XAUT-3730-281230" for x in db.added)


def test_gold_options_straddle_backtest_replay(monkeypatch, tmp_path):
    # Hermetic: ignore any local (gitignored) gold-data/ spot history, which would let day 2 trade on simulated prices.
    monkeypatch.setattr("app.backtesting.gold_options_straddle.settings.gold_data_dir", tmp_path)
    # Entry: 2026-12-01 10:00 IST (04:30 UTC) -> Expiry: 2026-12-01 21:30 IST (16:00 UTC)
    entry_ts = int(datetime(2026, 12, 1, 4, 30, tzinfo=UTC).timestamp())
    mid_ts = int(datetime(2026, 12, 1, 10, 0, tzinfo=UTC).timestamp())
    exit_ts = int(datetime(2026, 12, 1, 15, 45, tzinfo=UTC).timestamp())

    async def _fake_candles(symbol: str, resolution: str, start_ts: int, end_ts: int):
        if symbol == ".DEXAUTUSD":
            return [
                {"time": entry_ts, "close": 3730.0},
                {"time": mid_ts, "close": 3731.0},
                {"time": exit_ts, "close": 3730.0},
            ]
        if symbol == "MARK:C-XAUT-3730-011226":
            return [
                {"time": entry_ts, "close": 18.0},
                {"time": mid_ts, "close": 11.0},
                {"time": exit_ts, "close": 6.0},
            ]
        if symbol == "MARK:P-XAUT-3730-011226":
            return [
                {"time": entry_ts, "close": 19.0},
                {"time": mid_ts, "close": 12.0},
                {"time": exit_ts, "close": 6.0},
            ]
        return []

    monkeypatch.setattr("app.backtesting.gold_options_straddle.public_history_candles", _fake_candles)

    cfg = GoldOptionsStraddleConfig(
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 2),  # 2nd day has no candles -> must skip cleanly without fabricating prices
        entry_time_ist="10:00",
        exit_time_ist="21:15",
        exit_next_day=False,
        lots_per_leg=100,
        initial_capital_usd=1000.0,
        tp_value=90.0,
        tp_unit="percent",
        trailing_sl_enabled=False,
    )
    report = asyncio.run(run_gold_options_straddle_backtest(cfg))
    assert report["symbol"] == "XAUT"
    assert report["traded_sessions"] == 1
    assert report["skipped_sessions"] == 1
    trade = report["trades"][0]
    assert trade["strike"] == "3730"
    assert trade["ce"]["symbol"] == "C-XAUT-3730-011226"
    assert float(trade["gross_pnl_usd"]) > 0
    assert float(trade["net_pnl_usd"]) > 0
    assert len(trade["timeline"]) >= 3


def test_gold_options_gross_timeline_sl_be_and_trailing(monkeypatch):
    entry_ts = int(datetime(2026, 12, 1, 4, 30, tzinfo=UTC).timestamp())
    t1 = int(datetime(2026, 12, 1, 6, 0, tzinfo=UTC).timestamp())
    t2 = int(datetime(2026, 12, 1, 8, 0, tzinfo=UTC).timestamp())
    t3 = int(datetime(2026, 12, 1, 10, 0, tzinfo=UTC).timestamp())

    async def _fake_candles(symbol: str, resolution: str, start_ts: int, end_ts: int):
        if symbol == ".DEXAUTUSD":
            return [{"time": t, "close": 3730.0} for t in (entry_ts, t1, t2, t3)]
        if symbol == "MARK:C-XAUT-3730-011226":
            return [
                {"time": entry_ts, "close": 300.0},
                {"time": t1, "close": 240.0},  # +100 pts comb -> +$20 at 200 lots
                {"time": t2, "close": 200.0},  # +200 pts comb -> +$40 peak -> 50% trail = +$20 floor
                {"time": t3, "close": 255.0},  # +90 pts comb -> +$18 <= +$20 -> trailing_stop_loss
            ]
        if symbol == "MARK:P-XAUT-3730-011226":
            return [
                {"time": entry_ts, "close": 300.0},
                {"time": t1, "close": 260.0},
                {"time": t2, "close": 200.0},
                {"time": t3, "close": 255.0},
            ]
        return []

    monkeypatch.setattr("app.backtesting.gold_options_straddle.public_history_candles", _fake_candles)
    cfg = GoldOptionsStraddleConfig(
        start_date=date(2026, 12, 1),
        end_date=date(2026, 12, 1),
        entry_time_ist="10:00",
        exit_time_ist="21:15",
        exit_next_day=False,
        lots_per_leg=200,
        sl_value=50.0,
        sl_unit="percent",
        tp_value=50.0,
        tp_unit="percent",
        breakeven_enabled=True,
        breakeven_activation_usd=20.0,
        breakeven_activation_unit="percent",
        breakeven_buffer_usd=1.0,
        trailing_sl_enabled=True,
        trailing_activation_usd=30.0,
        trailing_activation_unit="percent",
        trailing_offset_usd=50.0,
        trailing_offset_unit="percent",
        fee_bps=1.5,
        include_simulated=False,
    )
    report = asyncio.run(run_gold_options_straddle_backtest(cfg))
    assert report["traded_sessions"] == 1
    trade = report["trades"][0]
    assert trade["initial_sl_usd"] == -60.0
    assert trade["exit_reason"] == "trailing_stop_loss"
    tl = trade["timeline"]
    assert tl[0]["sl_usd"] == -60.0
    # Exit bar checks gross P&L vs gross SL floor (+$20) and carries net_pnl_usd + fees_usd
    assert tl[-1]["pnl_usd"] == 18.0
    assert tl[-1]["sl_usd"] == 20.0
    assert tl[-1]["sl_rule"] == "trailing"
    assert tl[-1]["net_pnl_usd"] < tl[-1]["pnl_usd"]
    assert tl[-1]["fees_usd"] > 0
