from __future__ import annotations

from email.message import EmailMessage

from app.services.email_charts import (
    render_digest_chart,
    render_lifecycle_chart,
    render_payoff_chart,
)
from app.services.email_notifications import build_action_email_bundle


def _sample_positions(asset: str = "BTC") -> list[dict]:
    spot = 47610.70 if asset == "BTC" else 3740.0
    strike = 47600 if asset == "BTC" else 3740
    return [
        {
            "symbol": f"C-{asset}-{strike}-071226",
            "size": -100,
            "entry_price": 158.0 if asset == "BTC" else 18.2,
            "mark_price": 160.91 if asset == "BTC" else 17.5,
            "contract_value": 0.001,
            "entry_spot_usd": spot,
            "expiry_remaining": "59m",
            "unrealized_pnl_usd": -0.29 if asset == "BTC" else 0.07,
        },
        {
            "symbol": f"P-{asset}-{strike}-071226",
            "size": -100,
            "entry_price": 148.0 if asset == "BTC" else 17.3,
            "mark_price": 149.44 if asset == "BTC" else 16.9,
            "contract_value": 0.001,
            "entry_spot_usd": spot,
            "expiry_remaining": "59m",
            "unrealized_pnl_usd": -0.14 if asset == "BTC" else 0.04,
        },
    ]


def test_entry_email_btc_and_xaut_full_width_and_payoff_chart():
    for asset, spot in (("BTC", 47610.70), ("XAUT", 3740.0)):
        subj, plain, html_body, charts = build_action_email_bundle(
            event_type="STRADDLE EXECUTED",
            title=f"Sideways {asset} ATM Straddle · Entered",
            subtitle=f"Sold {asset} ATM straddle",
            mode="PAPER",
            pnl_usd=0.0,
            fees_usd=3.37,
            peak_pnl_usd=0.0,
            floor_pnl_usd=-15.30,
            spot_usd=spot,
            positions=_sample_positions(asset),
            details={"Algo": f"Sideways {asset} ATM Straddle", "Leverage": "50x"},
        )
        assert asset in subj
        assert "max-width:640px" in html_body
        assert f"Entry {asset} spot" in html_body
        assert "Credit collected" in html_body
        assert "Open positions (2)" in html_body
        assert "viewport" in html_body
        assert "@media only screen and (max-width: 700px)" in html_body
        assert f"Estimated P&amp;L if {asset} moves" in html_body
        assert len(charts) == 1
        cid, png_bytes, _ = charts[0]
        assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")
        assert f'src="cid:{cid}"' in html_body
        assert "HOLD" in plain


def test_exit_email_has_combined_premium_entry_exit_spot_and_infographic():
    subj, plain, html_body, charts = build_action_email_bundle(
        event_type="TRAILING SL HIT",
        title="Sideways BTC ATM Straddle · Trailing Sl Hit",
        subtitle="Combined P&L +$8.40 dropped below floor +$8.50",
        mode="PAPER",
        pnl_usd=8.40,
        fees_usd=3.37,
        peak_pnl_usd=12.00,
        floor_pnl_usd=8.50,
        spot_usd=47627.0,
        positions=_sample_positions("BTC"),
        details={"Closed Positions": "2/2"},
    )
    assert subj.startswith("[PAPER] ") and "Net after fees +$5.03" in subj
    assert "Closed legs (2)" in html_body
    assert "Open positions" not in html_body
    assert "P&amp;L breakdown" in html_body
    assert "$-" not in html_body  # costs render as -$x
    assert "Combined option premium, entry → exit" in html_body
    assert "306.00 pts" in html_body
    assert "BTC spot, entry → exit" in html_body
    assert "47,610.70" in html_body
    assert "47,627.00" in html_body
    assert "Trade review" in html_body
    assert "NVIDIA NIM" not in html_body
    assert "Estimated P&amp;L if" not in html_body
    assert "Verdict: HOLD" not in plain
    assert charts == []


def test_protection_lock_email_focuses_on_floor_and_cushion():
    _subj, _plain, html_body, charts = build_action_email_bundle(
        event_type="BREAKEVEN LOCKED",
        title="Sideways BTC ATM Straddle · Profit Floor Locked",
        subtitle="Open P&L reached +$6.20, locking floor at +$4.37",
        mode="PAPER",
        pnl_usd=6.20,
        fees_usd=3.37,
        peak_pnl_usd=6.50,
        floor_pnl_usd=4.37,
        spot_usd=47605.0,
        positions=_sample_positions("BTC"),
    )
    assert "Protected positions (2)" in html_body
    assert "Cushion above floor" in html_body
    assert "Floor and cushion" in html_body
    assert "Floor check" in html_body
    assert charts == []


def test_incident_and_test_emails_skip_irrelevant_charts_and_matrices():
    _, _, err_html, err_charts = build_action_email_bundle(
        event_type="ALGO ERROR",
        title="Exchange Check Error",
        subtitle="Delta API rate limit exceeded (429)",
        mode="LIVE",
        spot_usd=47600.0,
    )
    assert "Diagnosis" in err_html
    assert "Estimated P&amp;L if" not in err_html
    assert err_charts == []

    _, _, test_html, test_charts = build_action_email_bundle(
        event_type="TEST NOTIFICATION",
        title="SMTP Email Alerts Connected",
        subtitle="SMTP verified",
        mode="PAPER",
        details={"Recipient": "trader@example.com", "TLS": "Enabled"},
    )
    assert "Email alerts" in test_html
    assert "NVIDIA NIM" not in test_html
    assert "Quantitative" not in test_html
    assert test_charts == []


def test_digest_infographic_and_mime_related_attachment():
    _, _, dig_html, _ = build_action_email_bundle(
        event_type="ACCOUNT DIGEST",
        title="Account & Performance Brief",
        subtitle="Wallet $100 · Today +$5.00",
        mode="PAPER",
        pnl_usd=5.0,
        fees_usd=1.2,
        spot_usd=47600.0,
        details={"Wallet Balance": "$100.00"},
        digest_stats={
            "today": {"gross_pnl_usd": 6.2, "fees_usd": 1.2, "net_pnl_usd": 5.0},
            "yesterday": {"gross_pnl_usd": 3.0, "fees_usd": 1.0, "net_pnl_usd": 2.0},
            "open_upnl": 1.5,
        },
    )
    assert "Today vs yesterday" in dig_html

    png = render_payoff_chart(_sample_positions("BTC"), 47600.0)
    assert png is not None and png.startswith(b"\x89PNG\r\n\x1a\n")
    assert render_lifecycle_chart(pnl_usd=10.0, fees_usd=2.0, peak_pnl_usd=15.0, floor_pnl_usd=8.0) is not None
    assert render_digest_chart({"net_pnl_usd": 5}, {"net_pnl_usd": 2}) is not None

    msg = EmailMessage()
    msg.set_content("plain")
    msg.add_alternative('<img src="cid:chart_main" />', subtype="html")
    msg.get_payload()[1].add_related(png, maintype="image", subtype="png", cid="<chart_main>", filename="chart_main.png")
    raw = msg.as_string()
    assert "Content-ID: <chart_main>" in raw
    assert "image/png" in raw


def test_long_xaut_option_brief_rejects_leaked_btc_spot_and_uses_long_labels():
    long_put = [
        {
            "symbol": "P-XAUT-3700-111226",
            "side": "long",
            "size": 1258,
            "entry_price": 20.20,
            "mark_price": 24.30,
            "contract_value": 0.001,
            "spot_price": 3779.81,
            "entry_spot_usd": 50860.80,  # simulated stale BTC snapshot leak -> must be rejected
            "expiry_remaining": "1d 21h",
            "unrealized_pnl_usd": 5.16,
            "greeks": {"delta": -0.395, "gamma": 0.003672, "theta": -14.0794, "vega": 0.9},
        }
    ]
    subj, plain, html_body, charts = build_action_email_bundle(
        event_type="ACTIVE POSITION BRIEF",
        title="Position brief · P-XAUT-3700-111226",
        subtitle="On-demand AI analysis for 1 active position(s) on Delta Exchange India.",
        mode="LIVE",
        pnl_usd=5.16,
        fees_usd=1.12,
        floor_pnl_usd=-50.0,
        spot_usd=50860.80,  # leaked BTC spot -> must resolve back to 3779.81
        positions=long_put,
        details={
            "Open Legs": "P-XAUT-3700-111226",
            "Entry Time (IST)": "09 Dec, 09:03:47 PM IST",
            "Holding Duration": "2h 44m",
            "Hard Stop Loss": "-$50.00",
        },
    )
    assert "Position brief" in subj
    assert "50,860" not in html_body
    assert "1245" not in html_body
    assert "3,779.81" in html_body
    assert "Current XAUT spot" in html_body
    assert "Premium paid" in html_body
    assert "Credit collected" not in html_body
    assert "Timing (IST)" in html_body
    assert "Open for" in html_body and "2h 44m" in html_body
    assert "Negative theta" not in html_body and "theta decay pushes P&L higher" not in html_body
    assert "-$14.08/day" in html_body
    assert "Below $3,679.80" in html_body
    assert "Hard SL: -$50.00" in html_body
    assert "TP is $35" not in html_body
    assert len(charts) == 1 and charts[0][1].startswith(b"\x89PNG\r\n\x1a\n")
    # Ensure scenario Now shocks clamp downside at entry cost (-$25.41), never linear -$400
    assert "+$402.04" not in plain and "-$392" not in plain


def test_send_active_trade_ai_email_uses_xaut_spot_when_gold_open(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services import email_notifications, portfolio_services

    monkeypatch.setattr(
        portfolio_services,
        "active_trades",
        AsyncMock(
            return_value={
                "btc_spot_usd": 50860.80,
                "xaut_spot_usd": 3765.40,
                "account": {"total_balance_usd": 64.37},
                "positions": [
                    {
                        "symbol": "P-XAUT-3700-111226",
                        "side": "long",
                        "size": 1258,
                        "entry_price": 20.20,
                        "mark_price": 24.30,
                        "contract_value": 0.001,
                        "spot_price": 3765.40,
                        "entry_spot_usd": 3779.81,
                        "entry_time_utc": "2026-12-09T15:33:47+00:00",
                        "entry_time_ist": "09 Dec, 09:03:47 PM IST",
                        "expiry_remaining": "1d 21h",
                        "unrealized_pnl_usd": 5.16,
                    }
                ],
            }
        ),
    )
    captured = {}

    async def _fake_send(account, **kwargs):
        captured.update(kwargs)
        return True

    monkeypatch.setattr(email_notifications, "send_action_email", _fake_send)
    acct = SimpleNamespace(
        id=2,
        balance_protection_enabled=True,
        balance_protection_max_loss_usd="50",
        balance_protection_max_loss_unit="usd",
        balance_protection_breakeven_enabled=True,
        balance_protection_breakeven_activation_usd="20",
        balance_protection_breakeven_profit_usd="1",
        balance_protection_trailing_enabled=True,
        balance_protection_trail_activation_usd="20",
        balance_protection_trail_offset_usd="50",
        balance_protection_locked_floor_usd=None,
    )
    res = asyncio.run(portfolio_services.send_active_trade_ai_email(acct, db=None))
    assert res["sent"] is True
    assert captured["event_type"] == "ACTIVE POSITION BRIEF"
    assert captured["spot_usd"] == 3765.40
    assert captured["details"]["Entry Time (IST)"] == "09 Dec, 09:03:47 PM IST"
    assert captured["details"]["Hard Stop Loss"] == "-$50.00"


def test_order_receipt_and_manual_close_omit_dash_kpis_and_support_futures():
    # Order receipt without open positions -> clean order KPIs without Open P&L / SL dashes
    _, _, ord_html, ord_charts = build_action_email_bundle(
        event_type="TRADE EXECUTED",
        title="Live Order Submitted · SELL C-XAUT-3760-101226",
        subtitle="Limit order for 100 contract(s) on C-XAUT-3760-101226.",
        mode="LIVE",
        spot_usd=3762.50,
        details={
            "Symbol": "C-XAUT-3760-101226",
            "Side": "SELL",
            "Size": 100,
            "Limit Price": 12.5,
            "Entry Time (IST)": "09 Dec 2026, 09:10:00 PM IST",
        },
    )
    assert "SELL 100" in ord_html
    assert "Stop loss" not in ord_html
    assert "Timing (IST)" in ord_html
    assert ord_charts == []

    # Manual close without peak_pnl_usd -> omits blank Peak P&L dash card
    _, _, close_html, _ = build_action_email_bundle(
        event_type="POSITION CLOSED",
        title="Position Closed · C-BTC-49000-101226",
        subtitle="Submitted reduce-only BUY order for 100 contract(s).",
        mode="LIVE",
        pnl_usd=12.4,
        fees_usd=1.8,
        spot_usd=49100.0,
        positions=_sample_positions("BTC")[:1],
    )
    assert "Gross P&amp;L" in close_html
    assert "Net after fees" in close_html
    assert "Peak P&amp;L" not in close_html
    assert "Exit floor" not in close_html

    # Futures exposure -> linear payoff + no fake option theta claim
    fut_pos = [
        {
            "symbol": "XAUTUSD",
            "contract_type": "perpetual_futures",
            "size": 100,
            "entry_price": 3740.0,
            "mark_price": 3760.0,
            "contract_value": 0.001,
            "spot_price": 3760.0,
            "entry_spot_usd": 3740.0,
            "unrealized_pnl_usd": 2.0,
            "greeks": {"delta": 0.1, "gamma": 0.0, "theta": 0.0, "vega": 0.0},
        }
    ]
    _, _, fut_html, fut_charts = build_action_email_bundle(
        event_type="ACTIVE TRADE ENTERED",
        title="New Active Trade · XAUTUSD",
        subtitle="Detected 1 new open position(s)",
        mode="LIVE",
        pnl_usd=2.0,
        fees_usd=0.3,
        spot_usd=3760.0,
        positions=fut_pos,
    )
    assert "Linear futures exposure" in fut_html
    assert "XAUTUSD" in fut_html
    assert len(fut_charts) == 1


def test_digest_includes_both_btc_and_xaut_spots(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services import email_notifications, portfolio_services

    monkeypatch.setattr(email_notifications, "alert_recipient", lambda _a: "amit@example.com")
    monkeypatch.setattr(
        portfolio_services,
        "portfolio_overview",
        AsyncMock(
            return_value={
                "btc_spot_usd": 49500.0,
                "xaut_spot_usd": 3762.5,
                "summary": {"total_balance_usd": 120.0, "available_balance_usd": 100.0, "unrealized_pnl_usd": 5.2},
                "positions": [
                    {"symbol": "P-XAUT-3700-111226", "size": 100, "entry_price": 20.0, "mark_price": 24.0, "unrealized_pnl_usd": 0.4},
                ],
                "daily_ledger": [],
            }
        ),
    )
    monkeypatch.setattr(portfolio_services, "portfolio_day_detail", AsyncMock(return_value={}))
    monkeypatch.setattr(email_notifications, "resolve_user_nim_credentials", lambda _a: (None, ""))
    monkeypatch.setattr(email_notifications, "load_operator_nim", lambda: (None, ""))

    sent_payload = {}

    def _fake_smtp(to_addr, subject, plain, html_body, charts=None):
        sent_payload["subject"] = subject
        sent_payload["html"] = html_body
        sent_payload["plain"] = plain

    monkeypatch.setattr(email_notifications, "_send_email_sync", _fake_smtp)
    acct = SimpleNamespace(
        id=2,
        name="Amit",
        email="amit@example.com",
        delta_key_encrypted="k",
        balance_protection_locked_floor_usd=None,
        balance_protection_peak_pnl_usd=None,
        digest_last_sent_at=None,
    )
    assert asyncio.run(email_notifications.send_account_digest_email(None, acct)) is True
    assert "$49,500 / $3,762" in sent_payload["html"] or "$49,500 / $3,763" in sent_payload["html"]
    assert "BTC $49,500.00" in sent_payload["html"]
    assert "XAUT $3,762.50" in sent_payload["html"]


def test_algo_engine_fires_breakeven_locked_not_trailing_when_breakeven_triggers_first(monkeypatch):
    import asyncio
    from datetime import UTC, datetime
    from json import dumps
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from app.services import algo_engine

    now_utc = datetime.now(UTC)
    algo = SimpleNamespace(
        id=21,
        owner_key="operator",
        name="Sideways Gold (XAUT) ATM Straddle",
        strategy_type="xaut_atm_straddle",
        is_active=True,
        execution_mode="paper",
        symbol="XAUT",
        expiry_mode="daily",
        entry_time_ist="22:00",
        exit_time_ist="21:15",
        exit_next_day=True,
        active_days_json="[0,1,2,3,4,5,6]",
        lots_per_leg=1000,
        leverage=50,
        sideways_filter_enabled=False,
        max_spot_move_pct=1.2,
        min_combined_premium_usd=0.0,
        combined_stop_loss_usd=50.0,
        combined_sl_unit="percent",
        combined_take_profit_usd=50.0,
        combined_tp_unit="percent",
        trailing_sl_enabled=True,
        trailing_sl_activate_usd=60.0,
        trailing_activate_unit="percent",
        trailing_sl_offset_usd=50.0,
        trailing_offset_unit="percent",
        disable_tp_on_trailing=False,
        breakeven_enabled=True,
        move_sl_to_breakeven_usd=20.0,
        breakeven_unit="percent",
        breakeven_buffer_usd=1.0,
        trailing_peak_pnl_usd=None,
        trailing_floor_pnl_usd=None,
        last_entered_date_ist=now_utc.astimezone(algo_engine.IST).date().isoformat(),
        last_run_at=None,
        last_status="monitoring",
        last_message="",
        total_runs=0,
        total_pnl_usd=0.0,
    )
    open_cycle = SimpleNamespace(
        id=77,
        algo_id=21,
        algo_name=algo.name,
        owner_key="operator",
        mode="paper",
        status="paper",
        entry_time_utc=now_utc,
        entry_spot_usd=3760.0,
        starting_capital_usd=100.0,
        ending_capital_usd=100.0,
        capital_return_pct=0.0,
        call_symbol="C-XAUT-3760-311230",
        put_symbol="P-XAUT-3760-311230",
        lots_per_leg=1000,
        entry_combined_premium_usd=20.0,
        exit_combined_premium_usd=15.0,
        orders_json=dumps(
            [
                {"action": "ENTRY", "leg": "CALL", "symbol": "C-XAUT-3760-311230", "side": "sell", "size": 1000, "price": 10.0},
                {"action": "ENTRY", "leg": "PUT", "symbol": "P-XAUT-3760-311230", "side": "sell", "size": 1000, "price": 10.0},
            ]
        ),
        gross_pnl_usd=0.0,
        fees_usd=0.0,
        net_pnl_usd=0.0,
        peak_pnl_usd=0.0,
        close_reason=None,
    )

    monkeypatch.setattr(
        algo_engine,
        "public_option_tickers",
        AsyncMock(
            return_value=[
                {"symbol": "C-XAUT-3760-311230", "mark_price": 8.0, "spot_price": 3762.0, "contract_value": 0.001},
                {"symbol": "P-XAUT-3760-311230", "mark_price": 8.0, "spot_price": 3762.0, "contract_value": 0.001},
            ]
        ),
    )
    captured = {}
    monkeypatch.setattr(algo_engine, "fire_action_email", lambda _acc, **kw: captured.update(kw))

    class FakeDb:
        async def scalar(self, _stmt):
            return open_cycle

        async def flush(self):
            return None

        def add(self, _obj):
            return None

    res = asyncio.run(algo_engine.evaluate_algo_cycle(FakeDb(), algo, None))
    assert res["status"] == "monitoring"
    assert captured["event_type"] == "BREAKEVEN LOCKED"
    assert captured["details"]["Protection Rule"] == "Breakeven Lock"




def test_email_figures_are_labelled_truthfully():
    # Digest: "Open P&L" is the open positions' P&L, never today's realized net.
    _, _, dig_html, _ = build_action_email_bundle(
        event_type="ACCOUNT DIGEST",
        title="Account & Performance Brief",
        subtitle="Wallet $134.47",
        mode="LIVE",
        pnl_usd=-1.78,
        fees_usd=0.78,
        details={"Wallet Balance": "$134.47"},
        digest_stats={"today": {"net_pnl_usd": -1.78, "fees_usd": 0.78}, "yesterday": {"net_pnl_usd": 0.0}, "open_upnl": 0.0},
    )
    assert 'Open P&amp;L</div><div style="font-size:22px;font-weight:700;letter-spacing:-0.02em;color:#1c1a17' in dig_html

    # Reconciled cycle: last mark-to-market, not a realized fill.
    subj, _, rec_html, _ = build_action_email_bundle(
        event_type="POSITION CLOSED",
        title="Gold · Cycle Reconciled",
        subtitle="Legs no longer open on Delta.",
        pnl_usd=4.2,
        fees_usd=0.08,
        details={"_pnl_basis": "Last MTM"},
    )
    assert "Last MTM net after fees +$4.12" in subj
    assert "Last MTM gross P&amp;L" in rec_html and "Realized" not in rec_html

    # Entry: no fabricated theta-capture forecast, no meaningless "Mid" column, costs as -$x.
    _, plain, entry_html, _ = build_action_email_bundle(
        event_type="STRADDLE EXECUTED",
        title="Gold ATM Straddle Entered",
        subtitle="[LIVE] Sold straddle",
        pnl_usd=0.0,
        fees_usd=0.5,
        floor_pnl_usd=-15.9,
        spot_usd=3740.0,
        positions=_sample_positions("XAUT"),
    )
    assert "expected theta capture" not in plain
    assert ">Mid<" not in entry_html and "[LIVE]" not in entry_html.split("<body")[1]
    assert "$-" not in entry_html


def test_branded_emails_attach_the_logo_and_plain_ones_do_not():
    from app.services import email_theme, mailer

    branded = mailer.build_message("a@example.com", "s", "p", email_theme.otp_email("123456", "Sign in"))
    assert [p["Content-ID"] for p in branded.walk() if p.get_content_type() == "image/png"] == ["<brand-logo>"]
    plain = mailer.build_message("a@example.com", "s", "p", "<p>hi</p>")
    assert not [p for p in plain.walk() if p.get_content_type() == "image/png"]
