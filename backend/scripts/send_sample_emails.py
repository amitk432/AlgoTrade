"""Send one sample of every email the app produces to a single address, through the real mail service.

Synthetic data only: no database, no Delta account, no AI provider calls, no orders. OTP codes are fake.
Usage (in a container that has the SMTP_* env):  python -m scripts.send_sample_emails you@example.com
Or from outside:  docker compose exec -T backend python - you@example.com < backend/scripts/send_sample_emails.py
"""

import asyncio
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock

from app.services import auth_service, email_notifications, mailer, portfolio_services

SPOT = 96_420.0
LEGS = [
    {"symbol": "C-BTC-96400-171226", "size": -100, "entry_price": 812.0, "mark_price": 655.0, "contract_value": 0.001,
     "unrealized_pnl_usd": 15.70, "entry_time_ist": "16 Dec 2026, 09:30 PM IST", "spot_price": SPOT},
    {"symbol": "P-BTC-96400-171226", "size": -100, "entry_price": 798.0, "mark_price": 702.0, "contract_value": 0.001,
     "unrealized_pnl_usd": 9.60, "entry_time_ist": "16 Dec 2026, 09:30 PM IST", "spot_price": SPOT},
]
ALGO = {"Algo": "BTC Night Straddle (sample)", "Window": "21:30 → 17:20 IST (+1d)", "Lots Per Leg": 100}

# (event_type, title, subtitle, pnl, peak, floor, extra details)
EVENTS = [
    ("TRADE EXECUTED", "Manual order filled · C-BTC-96400-171226", "Sell 100 lots at 812.0 (sample).", 0.0, None, None, {"Side": "Sell", "Order Type": "Limit"}),
    ("STRADDLE EXECUTED", "BTC Night Straddle · BTC ATM straddle entered", "Both legs filled at the ATM strike (sample).", 0.0, 0.0, -50.0, {**ALGO, "Hard SL / TP": "-$50.00 / +$60.00"}),
    ("ACTIVE TRADE ENTERED", "New position detected on Delta", "Open straddle picked up by the portfolio tracker (sample).", 0.0, None, None, {}),
    ("ACTIVE POSITION BRIEF", "Active position AI brief", "On-demand analysis of open positions (sample).", 25.30, 31.0, None, {}),
    ("BREAKEVEN LOCKED", "BTC Night Straddle · Breakeven locked", "Floor moved to breakeven plus buffer (sample).", 22.10, 24.0, 1.5, ALGO),
    ("TRAILING SL ACTIVE", "BTC Night Straddle · Trailing SL active", "Trailing floor now follows the peak (sample).", 38.40, 41.0, 20.5, ALGO),
    ("TAKE PROFIT HIT", "BTC Night Straddle · Take profit hit", "Combined TP reached; both legs closed (sample).", 60.20, 60.2, 60.0, ALGO),
    ("STOP LOSS HIT", "BTC Night Straddle · Stop loss hit", "Combined SL reached; both legs closed (sample).", -50.40, 4.0, -50.0, ALGO),
    ("BREAKEVEN SL HIT", "BTC Night Straddle · Breakeven SL hit", "Price returned to the breakeven floor (sample).", 1.40, 24.0, 1.5, ALGO),
    ("TRAILING SL HIT", "BTC Night Straddle · Trailing SL hit", "Trailing floor hit after a pullback (sample).", 20.30, 41.0, 20.5, ALGO),
    ("SCHEDULED EXIT", "BTC Night Straddle · Scheduled exit", "Exit time reached; both legs closed (sample).", 18.75, 31.0, None, ALGO),
    ("POSITION CLOSED", "Position closed · P-BTC-96400-171226", "Closed manually from Active Trades (sample).", 9.60, None, None, {}),
    ("BALANCE PROTECTION", "Balance protection closed all positions", "Daily loss limit reached (sample).", -75.00, 5.0, -75.0, {"Max Daily Loss": "$75.00"}),
    ("ALGO ERROR", "BTC Night Straddle · Entry failed", "Delta rejected the order: insufficient margin (sample).", None, None, None, {**ALGO, "Error": "insufficient_margin (sample)"}),
    ("EMERGENCY STOP", "Emergency stop", "All algos paused and open legs closed (sample).", -3.20, None, None, {"Algos Paused": 2}),
    ("TEST NOTIFICATION", "Email alerts connected", "Sample of the Settings test email.", None, None, None, {"Sender": mailer.SENDER}),
]


async def main(to: str) -> None:
    # Offline: built-in analysis instead of the AI provider, stubbed portfolio data instead of Delta.
    email_notifications.resolve_user_nim_credentials = lambda _a: (None, "")
    email_notifications.load_operator_nim = lambda: (None, "")
    portfolio_services.portfolio_overview = AsyncMock(return_value={
        "btc_spot_usd": SPOT, "xaut_spot_usd": 3_310.0, "positions": LEGS, "daily_ledger": [],
        "summary": {"total_balance_usd": 1_250.0, "available_balance_usd": 940.0, "unrealized_pnl_usd": 25.30},
    })
    portfolio_services.portfolio_day_detail = AsyncMock(return_value={"net_pnl_usd": 18.75, "gross_pnl_usd": 21.0})
    acct = SimpleNamespace(id=0, name="Sample Trader", email=to, email_alerts_enabled=True, delta_key_encrypted="sample",
                           balance_protection_locked_floor_usd=None, balance_protection_peak_pnl_usd=None, digest_last_sent_at=None)

    results = []
    for purpose in ("signup_verify", "password_reset"):
        await auth_service.send_email_otp(to, "000000", purpose)
        results.append(f"OTP {purpose}")
    for ev, title, sub, pnl, peak, floor, details in EVENTS:
        ok = await email_notifications.send_action_email(
            acct, event_type=ev, title=title, subtitle=sub, mode="PAPER", pnl_usd=pnl, fees_usd=1.85,
            peak_pnl_usd=peak, floor_pnl_usd=floor, spot_usd=SPOT, positions=LEGS, details=details, raise_on_error=True)
        results.append(f"{ev}: {'sent' if ok else 'SKIPPED'}")
    ok = await email_notifications.send_account_digest_email(None, acct, raise_on_error=True)
    results.append(f"ACCOUNT DIGEST: {'sent' if ok else 'SKIPPED'}")
    print("\n".join(results))


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
