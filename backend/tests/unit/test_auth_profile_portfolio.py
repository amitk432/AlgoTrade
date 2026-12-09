from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import duckdb
import httpx
from fastapi.testclient import TestClient

from app.integrations.delta_exchange.authentication import IndiaApiAuth, signature
from app.main import app
from app.services import auth_service, delta_credentials, portfolio_services


def test_india_api_auth_signs_query_and_json_body():
    auth = IndiaApiAuth("mykey123", "mysecret456")
    req = httpx.Request(
        "POST",
        "https://api.india.delta.exchange/v2/orders?test=1",
        content=b'{"product_id":27,"size":1}',
    )
    signed = next(auth.auth_flow(req))
    ts = signed.headers["timestamp"]
    expected = signature(
        "mysecret456",
        "POST",
        ts,
        "/v2/orders?test=1",
        body='{"product_id":27,"size":1}',
    )
    assert signed.headers["api-key"] == "mykey123"
    assert signed.headers["signature"] == expected


def test_password_scrypt_and_delta_vault_roundtrip():
    hashed = auth_service.hash_password("StrongPass123!")
    assert auth_service.verify_password("StrongPass123!", hashed)
    assert not auth_service.verify_password("WrongPass!", hashed)

    enc, hint = delta_credentials.encrypt_delta_pair("ab1234567890yz", "sec987654")
    assert hint == "ab12••••90yz"
    assert delta_credentials.decrypt_delta_pair(enc) == ("ab1234567890yz", "sec987654")

    user_obj = SimpleNamespace(delta_key_encrypted=enc)
    assert delta_credentials.resolve_user_delta_credentials(user_obj) == ("ab1234567890yz", "sec987654")


def test_google_oauth_state_roundtrip_and_providers():
    state = auth_service.sign_oauth_state("login")
    assert auth_service.verify_oauth_state(state) == "login"
    with TestClient(app) as client:
        resp = client.get("/api/auth/providers")
        assert resp.status_code == 200
        assert "enabled" in resp.json()


def test_profile_operator_virtual_and_validation():
    with TestClient(app) as client:
        unauth = client.get("/api/profile")
        assert unauth.status_code in (401, 403)
        prof = client.get("/api/profile", headers={"Authorization": "Bearer test-token"})
        assert prof.status_code == 200
        data = prof.json()
        assert data["role"] == "operator"
        assert data["operator_valid"] is True


def test_deribit_daily_usd_replay_uses_1330_ist_expiry(tmp_path, monkeypatch):
    import asyncio

    from app.backtesting import btc_straddle
    from app.services import option_ticks
    from app.strategies.btc_atm_straddle import StraddleRules

    ticks_db = tmp_path / "trades.duckdb"
    deribit_db = tmp_path / "deribit_daily_usd.duckdb"
    with duckdb.connect(str(ticks_db)) as db:
        db.execute("CREATE TABLE ticks (expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, price DECIMAL(18,8), size DECIMAL(18,8), buyer_role VARCHAR, sequence BIGINT, source_file VARCHAR)")
        db.execute("INSERT INTO ticks VALUES ('2024-04-01', 'C-BTC-70000-010424', '2024-04-01 05:00:00', 500, 1, 'maker', 1, 'd.csv')")
        db.execute("CREATE TABLE contracts AS SELECT expiry, symbol, 'C' AS side, 70000::DECIMAL(18,8) AS strike, min(traded_at) AS first_trade, max(traded_at) AS last_trade FROM ticks GROUP BY ALL")
        db.execute('CREATE TABLE source_files AS SELECT source_file, count(*) AS "rows", min(traded_at) AS first_trade, max(traded_at) AS last_trade FROM ticks GROUP BY 1')
        db.execute("CREATE TABLE archive_buckets AS SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket FROM ticks GROUP BY 1")

    with duckdb.connect(str(deribit_db)) as db:
        db.execute("CREATE TABLE ticks (expiry DATE, symbol VARCHAR, traded_at TIMESTAMP, sequence BIGINT, price DECIMAL(18,4), price_btc DECIMAL(18,8), index_price DECIMAL(18,2), size DECIMAL(18,8))")
        # 2021-06-15 04:30 UTC (10:00 IST) -> expiry 08:00 UTC (13:30 IST)
        db.execute("INSERT INTO ticks VALUES ('2021-06-15', 'C-BTC-40000-150621', '2021-06-15 04:20:00', 1, 200, 0.005, 40000, 1)")
        db.execute("INSERT INTO ticks VALUES ('2021-06-15', 'P-BTC-40000-150621', '2021-06-15 04:25:00', 2, 180, 0.0045, 40000, 1)")
        db.execute("INSERT INTO ticks VALUES ('2021-06-15', 'C-BTC-40000-150621', '2021-06-15 07:55:00', 3, 50, 0.00125, 40050, 1)")
        db.execute("INSERT INTO ticks VALUES ('2021-06-15', 'P-BTC-40000-150621', '2021-06-15 07:55:00', 4, 20, 0.0005, 40050, 1)")
        db.execute("CREATE TABLE contracts AS SELECT expiry, symbol, split_part(symbol,'-',1) AS side, 40000::DECIMAL(18,8) AS strike, min(traded_at) AS first_trade, max(traded_at) AS last_trade, count(*) AS trades FROM ticks GROUP BY ALL")
        db.execute("CREATE TABLE index_1m (time_utc TIMESTAMP, close DECIMAL(18,2))")
        db.execute("INSERT INTO index_1m VALUES ('2021-06-15 04:30:00', 40000), ('2021-06-15 08:00:00', 40050)")
        db.execute("CREATE TABLE archive_buckets AS SELECT time_bucket(INTERVAL '15 minutes', traded_at) AS bucket, count(*) AS regular_trades FROM ticks GROUP BY 1")
        db.execute("CREATE TABLE source_files AS SELECT 'deribit' AS source_file, count(*) AS rows, min(traded_at) AS first_trade, max(traded_at) AS last_trade FROM ticks")

    orig_connect = option_ticks.connect
    monkeypatch.setattr(option_ticks, "connect", lambda root=None: orig_connect(tmp_path))
    monkeypatch.setattr(option_ticks, "archive_directory", lambda root=None: tmp_path)

    from app.services.tick_preflight import straddle_session_coverage, timed_windows
    rules = StraddleRules(entry_time=datetime(2021, 6, 15, 10, 0).time(), exit_time=None, stop_loss={"unit": "points", "value": 2000}, take_profit={"unit": "points", "value": 2000})
    entry_day = date(2021, 6, 15)
    reference = btc_straddle.straddle_entry_reference(entry_day, entry_day, rules, {1})
    assert reference["entry_ist"] == "2021-06-15T10:00+05:30"
    assert Decimal(reference["premium_points"]) == Decimal(380)
    assert btc_straddle.straddle_entry_reference(entry_day, entry_day, rules, {0}) is None
    wins = list(timed_windows(date(2021, 6, 15), date(2021, 6, 15), rules, root=tmp_path))
    excluded, _ = straddle_session_coverage(wins, root=tmp_path, cutoff=datetime(2021, 6, 15, 9, 0))
    assert not excluded

    res = asyncio.run(btc_straddle.summarize_inr(date(2021, 6, 15), date(2021, 6, 15), rules.entry_time, rules, 100))
    assert res["traded_sessions"] == 1
    assert res["data_sources"] == {"ticks": 0, "hybrid": 0, "candles_1m": 0, "deribit_ticks": 1}
    assert res["trades"][0]["ce"]["exit_ist"].startswith("2021-06-15T13:30")
    assert Decimal(res["trades"][0]["ce"]["exit_price"]) == Decimal(50)
    assert Decimal(res["trades"][0]["pe"]["exit_price"]) == Decimal(0)


def test_portfolio_overview_and_option_chain_aggregation(monkeypatch):
    import asyncio

    class FakeClient:
        async def wallet_balances(self):
            return [{"asset_symbol": "USD", "balance": "1000", "available_balance": "750", "order_margin": "50", "position_margin": "200", "unrealized_pnl": "45.5"}]

        async def margined_positions(self):
            return [{
                "product_id": 101,
                "product_symbol": "C-BTC-60000-291126",
                "size": -100,
                "entry_price": "250",
                "mark_price": "190",
                "unrealized_pnl": "6.0",
                "realized_pnl": "0",
                "margin": "200",
                "product": {"contract_type": "call_options", "contract_value": "0.001"},
            }]

        async def open_orders(self):
            return [{"id": 999, "product_id": 102, "product_symbol": "P-BTC-60000-291126", "side": "sell", "order_type": "limit_order", "state": "open", "size": 100, "unfilled_size": 100, "limit_price": "220"}]

        async def all_recent_fills(self, **kwargs):
            now_iso = datetime.now(UTC).isoformat()
            return [
                {"id": 1, "order_id": 10, "product_symbol": "C-BTC-59000-281126", "side": "sell", "size": 100, "price": "300", "commission": "1.2", "meta_data": {"pnl": "18.5"}, "created_at": now_iso, "product": {"contract_type": "call_options"}},
                {"id": 2, "order_id": 11, "product_symbol": "P-BTC-59000-281126", "side": "buy", "size": 100, "price": "200", "commission": "0.8", "meta_data": {"pnl": "-4.5"}, "created_at": (datetime.now(UTC) - timedelta(days=1)).isoformat(), "product": {"contract_type": "put_options"}},
            ]

    async def fake_tickers(**kwargs):
        return [
            {
                "product_id": 101,
                "symbol": "C-BTC-60000-291126",
                "contract_type": "call_options",
                "strike_price": "60000",
                "mark_price": "190",
                "spot_price": "60050",
                "oi_contracts": "500",
                "turnover_usd": "120000",
                "quotes": {"best_bid": "188", "best_ask": "192", "mark_iv": "0.55"},
                "greeks": {"delta": "0.51", "gamma": "0.0002", "theta": "-18.2", "vega": "12.1"},
            },
            {
                "product_id": 102,
                "symbol": "P-BTC-60000-291126",
                "contract_type": "put_options",
                "strike_price": "60000",
                "mark_price": "180",
                "spot_price": "60050",
                "oi_contracts": "450",
                "turnover_usd": "110000",
                "quotes": {"best_bid": "178", "best_ask": "182", "mark_iv": "0.54"},
                "greeks": {"delta": "-0.49", "gamma": "0.0002", "theta": "-17.9", "vega": "12.0"},
            },
        ]

    monkeypatch.setattr(portfolio_services, "require_delta_client", lambda account: FakeClient())
    monkeypatch.setattr(portfolio_services, "public_btc_option_tickers", fake_tickers)

    overview = asyncio.run(portfolio_services.portfolio_overview(None))
    assert overview["summary"]["total_balance_usd"] == 1000.0
    assert overview["summary"]["realized_pnl_usd"] == 14.0
    assert overview["summary"]["total_fees_usd"] == 2.0
    assert overview["summary"]["net_realized_pnl_usd"] == 12.0
    assert overview["summary"]["open_positions_count"] == 1
    assert overview["summary"]["unrealized_pnl_usd"] == 5.8
    assert len(overview["charts"]["equity_curve"]) == 2


def test_normalize_supabase_url_with_at_and_pgbouncer():
    from app.core.config import normalize_async_db_url

    url, args = normalize_async_db_url(
        "postgresql://postgres.proj:MyP@ss@123!@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true"
    )
    assert url.startswith("postgresql+asyncpg://postgres.proj:MyP%40ss%40123%21@aws-1-ap-northeast-1.pooler.supabase.com:6543/postgres")
    assert "pgbouncer" not in url
    assert args["ssl"] == "require"
    assert args["statement_cache_size"] == 0


def test_reconcile_daily_ledger_wallet_and_order_history():
    txs = [
        {"asset_symbol": "USD", "transaction_type": "deposit", "amount": "400", "balance": "400", "created_at": "2026-11-26T06:00:00Z"},
        {"asset_symbol": "USD", "transaction_type": "cashflow", "amount": "50", "balance": "450", "created_at": "2026-11-26T09:00:00Z"},
        {"asset_symbol": "USD", "transaction_type": "commission", "amount": "-2.5", "balance": "447.5", "created_at": "2026-11-26T09:01:00Z"},
        {"asset_symbol": "USD", "transaction_type": "settlement", "amount": "-20", "balance": "427.5", "created_at": "2026-11-27T12:00:00Z"},
        {"asset_symbol": "USD", "transaction_type": "commission", "amount": "-1.5", "balance": "426", "created_at": "2026-11-27T12:01:00Z"},
        {"asset_symbol": "USD", "transaction_type": "withdrawal", "amount": "-50", "balance": "376", "created_at": "2026-11-27T12:30:00Z"},
        {"asset_symbol": "USD", "transaction_type": "referral_bonus", "amount": "1.0", "balance": "377", "created_at": "2026-11-27T13:00:00Z"},
    ]
    orders = [
        {
            "id": 1001,
            "product_symbol": "C-BTC-90000-271126",
            "side": "sell",
            "order_type": "market_order",
            "size": 10,
            "average_fill_price": "250",
            "state": "closed",
            "created_at": "2026-11-26T09:00:00Z",
            "meta_data": {"pnl": "50.0", "net_pnl": "47.5", "cashflow": "50.0", "source": "limit"},
            "product": {"contract_type": "call_options"},
        },
        {
            "id": 1002,
            "product_symbol": "P-BTC-90000-271126",
            "side": "buy",
            "order_type": "market_order",
            "size": 10,
            "average_fill_price": "150",
            "state": "closed",
            "created_at": "2026-11-27T12:00:00Z",
            "meta_data": {"pnl": "-20.0", "net_pnl": "-21.5", "cashflow": "0", "source": "settlement"},
            "product": {"contract_type": "put_options"},
        },
    ]
    rows, stats = portfolio_services._reconcile_daily_ledger(txs, orders, [])
    assert len(rows) == 2
    assert rows[0]["opening_balance_usd"] == 0.0
    assert rows[0]["closing_balance_usd"] == 447.5
    assert rows[0]["gross_pnl_usd"] == 50.0
    assert rows[0]["fees_usd"] == 2.5
    assert rows[1]["opening_balance_usd"] == 447.5
    assert rows[1]["closing_balance_usd"] == 377.0
    assert rows[1]["withdrawals_usd"] == 50.0
    assert stats["total_deposits_usd"] == 400.0
    assert stats["total_withdrawals_usd"] == 50.0
    assert stats["total_fees_usd"] == 4.0
    assert stats["gross_realized_pnl_usd"] == 30.0
    assert stats["net_realized_pnl_usd"] == 26.0
    assert stats["win_rate_pct"] == 50.0


def test_intraday_tracking_1m_profit_loss_stats():
    import asyncio
    from json import dumps

    from app.models.portfolio_models import ActiveTradeSnapshot

    class FakeDB:
        def __init__(self, rows):
            self.rows = rows

        async def scalars(self, stmt):
            return SimpleNamespace(all=lambda: self.rows)

    day = date(2026, 11, 28)
    s1 = ActiveTradeSnapshot(
        owner_key="operator",
        trade_date_ist=day,
        sampled_at=datetime(2026, 11, 28, 4, 30, tzinfo=UTC),
        total_balance_usd=255.72,
        total_unrealized_pnl_usd=18.5,
        positions_count=1,
        btc_spot_usd=95000.0,
        positions_json=dumps([{"symbol": "C-BTC-96000-281126", "unrealized_pnl_usd": 18.5, "mark_price": 220, "entry_price": 250, "side": "short", "size": -10}]),
    )
    s2 = ActiveTradeSnapshot(
        owner_key="operator",
        trade_date_ist=day,
        sampled_at=datetime(2026, 11, 28, 4, 31, tzinfo=UTC),
        total_balance_usd=255.72,
        total_unrealized_pnl_usd=-6.25,
        positions_count=1,
        btc_spot_usd=95500.0,
        positions_json=dumps([{"symbol": "C-BTC-96000-281126", "unrealized_pnl_usd": -6.25, "mark_price": 270, "entry_price": 250, "side": "short", "size": -10}]),
    )
    duplicate = ActiveTradeSnapshot(
        owner_key="operator",
        trade_date_ist=day,
        sampled_at=datetime(2026, 11, 28, 4, 30, 30, tzinfo=UTC),
        total_balance_usd=s1.total_balance_usd,
        total_unrealized_pnl_usd=s1.total_unrealized_pnl_usd,
        positions_count=1,
        positions_json=s1.positions_json,
    )
    res = asyncio.run(portfolio_services.intraday_tracking(FakeDB([s1, duplicate, s2]), None, target_date=day))
    assert res["portfolio_series"][0]["sampled_at"] == "2026-11-28T10:00:30+05:30"
    assert res["samples_count"] == 2
    assert res["portfolio_stats"]["peak_usd"] == 0.3
    assert res["portfolio_stats"]["trough_usd"] == -0.2
    assert res["portfolio_stats"]["minutes_in_profit"] == 1
    assert res["portfolio_stats"]["minutes_in_loss"] == 1
    assert res["portfolio_stats"]["time_in_profit_pct"] == 50.0
    assert res["selected_symbol"] == "C-BTC-96000-281126"
    assert res["trade_stats"]["peak_time_ist"] == "10:00"
    assert res["trade_stats"]["trough_time_ist"] == "10:01"



def test_short_option_pnl_matches_signed_mark_instead_of_raw_premium():
    positions = portfolio_services._enrich_positions([
        {"product_symbol": "P-BTC-59400-291126", "size": -100, "entry_price": "308",
         "mark_price": "236.66", "unrealized_pnl": "23.80"},
        {"product_symbol": "C-BTC-59400-291126", "size": -100, "entry_price": "366",
         "mark_price": "430.72", "unrealized_pnl": "43.30"},
    ], {})
    assert [p["unrealized_pnl_usd"] for p in positions] == [7.134, -6.472]
    assert round(sum(p["unrealized_pnl_usd"] for p in positions), 2) == 0.66


def test_supabase_402_is_cached_and_backtest_list_defers_blobs(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    from app.repositories import backtest_repository
    from app.services import auth_service
    from app.workers.protection_loop import _ProtectedAccount, _check_user

    calls = 0

    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            nonlocal calls
            calls += 1
            return SimpleNamespace(status_code=402, json=lambda: {})

    monkeypatch.setattr(auth_service.settings, "next_public_supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(auth_service.settings, "next_public_supabase_publishable_key", "pub_key")
    monkeypatch.setattr(auth_service, "_SUPA_SETTINGS_CACHE", None)
    monkeypatch.setattr(auth_service.httpx, "AsyncClient", lambda **kw: FakeClient())

    assert asyncio.run(auth_service.supabase_google_enabled()) is False
    assert asyncio.run(auth_service.supabase_google_enabled()) is False
    assert calls == 1  # HTTP 402 is cached so repeated auth checks fall back immediately

    class CaptureSession:
        def __init__(self):
            self.sql = ""

        async def scalars(self, stmt):
            self.sql = str(stmt)
            return SimpleNamespace(all=lambda: [])

    cap = CaptureSession()
    asyncio.run(backtest_repository.list_saved(cap, SimpleNamespace(id=1)))
    assert "backtests.result_json" not in cap.sql.split("FROM")[0]
    assert "backtests.runs_gz" not in cap.sql.split("FROM")[0]

    # protection_loop._check_user must skip Postgres entirely when flat and needs_reset is False
    monkeypatch.setattr(
        "app.workers.protection_loop.DeltaClient",
        lambda *a, **k: SimpleNamespace(margined_positions=AsyncMock(return_value=[])),
    )
    sessions_called = False

    def fail_sessions():
        nonlocal sessions_called
        sessions_called = True
        raise AssertionError("DB should not be queried when flat")

    acct = _ProtectedAccount(user_id=7, creds=("k", "s"), permission="close_only", needs_reset=False)
    has_open: dict[int, bool] = {}
    idle_until: dict[int, float] = {}
    asyncio.run(_check_user(SimpleNamespace(begin=fail_sessions), acct, has_open, idle_until))
    assert sessions_called is False
    assert has_open[7] is False
    assert idle_until[7] > 0
