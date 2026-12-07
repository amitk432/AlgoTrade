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


def test_entry_email_btc_and_xaut_charts_and_responsive():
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
        assert f"Entry {asset} Spot" in html_body
        assert "Open Positions (2)" in html_body
        assert "viewport" in html_body
        assert "@media only screen and (max-width: 620px)" in html_body
        assert f"Estimated P&amp;L vs. {asset} Spot" in html_body
        assert len(charts) == 1
        cid, png_bytes, _ = charts[0]
        assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")
        assert f'src="cid:{cid}"' in html_body
        assert "HOLD" in plain


def test_exit_email_is_post_trade_debrief_not_active_prediction():
    subj, plain, html_body, charts = build_action_email_bundle(
        event_type="TRAILING SL HIT",
        title="Sideways BTC ATM Straddle · Trailing Sl Hit",
        subtitle="Combined P&L $3.20 dropped below floor $4.37",
        mode="PAPER",
        pnl_usd=3.20,
        fees_usd=3.37,
        peak_pnl_usd=4.90,
        floor_pnl_usd=4.37,
        spot_usd=47627.0,
        positions=_sample_positions("BTC"),
        details={"Closed Positions": "2/2"},
    )
    assert "TRAILING SL HIT" in subj
    assert "Closed Legs (2)" in html_body
    assert "Open Positions" not in html_body
    assert "AI Post-Trade Debrief" in html_body
    assert "Estimated P&amp;L vs." not in html_body
    assert "Verdict: HOLD" not in plain
    assert len(charts) == 1
    assert charts[0][1].startswith(b"\x89PNG\r\n\x1a\n")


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
    assert "Protected Positions (2)" in html_body
    assert "Floor Cushion" in html_body
    assert "AI Floor &amp; Cushion Brief" in html_body
    assert len(charts) == 1
    assert charts[0][1].startswith(b"\x89PNG\r\n\x1a\n")


def test_incident_and_test_emails_skip_irrelevant_charts_and_matrices():
    _, _, err_html, err_charts = build_action_email_bundle(
        event_type="ALGO ERROR",
        title="Exchange Check Error",
        subtitle="Delta API rate limit exceeded (429)",
        mode="LIVE",
        spot_usd=47600.0,
    )
    assert "AI Incident Diagnosis" in err_html
    assert "Estimated P&amp;L vs." not in err_html
    assert err_charts == []

    _, _, test_html, test_charts = build_action_email_bundle(
        event_type="TEST NOTIFICATION",
        title="SMTP Email Alerts Connected",
        subtitle="SMTP verified",
        mode="PAPER",
        details={"Recipient": "trader@example.com", "TLS": "Enabled"},
    )
    assert "SMTP Status" in test_html
    assert "NVIDIA NIM" not in test_html
    assert "Quantitative" not in test_html
    assert "Estimated P&amp;L vs." not in test_html
    assert test_charts == []


def test_digest_chart_and_mime_related_attachment():
    png = render_digest_chart(
        {"gross_pnl_usd": 24.5, "fees_usd": 3.4, "net_pnl_usd": 21.1},
        {"gross_pnl_usd": -8.0, "fees_usd": 2.1, "net_pnl_usd": -10.1},
        open_upnl=5.2,
    )
    assert png is not None and png.startswith(b"\x89PNG\r\n\x1a\n")
    assert render_payoff_chart(_sample_positions("BTC"), 47600.0) is not None
    assert render_lifecycle_chart(pnl_usd=10.0, fees_usd=2.0, peak_pnl_usd=15.0, floor_pnl_usd=8.0) is not None

    # Ensure MIME structure puts inline PNG into multipart/related cleanly
    msg = EmailMessage()
    msg.set_content("plain")
    msg.add_alternative('<img src="cid:chart_digest" />', subtype="html")
    msg.get_payload()[1].add_related(png, maintype="image", subtype="png", cid="<chart_digest>", filename="chart_digest.png")
    raw = msg.as_string()
    assert "Content-ID: <chart_digest>" in raw
    assert "image/png" in raw
