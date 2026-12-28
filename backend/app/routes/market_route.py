"""Read-only market data shared by both workspaces."""
import asyncio
from datetime import UTC, datetime
from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException

from app.core.security import Account
from app.integrations.delta_exchange.client import public_btc_spot, public_xaut_spot

router = APIRouter()


@router.get("/algos/options-preview")
async def get_options_preview(
    account: Account,
    symbol: Literal["BTC", "XAUT"] = "XAUT",
    expiry_mode: Literal["daily", "next_day", "weekly"] = "daily",
):
    """Fetch live Delta Exchange India option chain, ATM straddle quote, Greeks, and contract specs."""
    from app.integrations.delta_exchange.client import (
        public_max_leverage,
        public_option_tickers,
    )
    from app.services.algo_engine import _pick_atm_straddle, settlement_utc_for
    from app.services.finance_math import (
        DEFAULT_BTC_OPTION_CONTRACT_VALUE,
        num,
        option_fee_per_btc,
    )
    from app.services.portfolio_services import IST, _parse_symbol_expiry

    tickers = await public_option_tickers(symbol)
    spot = next((num(t.get("spot_price")) for t in tickers if t.get("spot_price")), None)
    if spot is None or spot <= 0:
        spot = await (public_xaut_spot() if symbol == "XAUT" else public_btc_spot())
    now_utc = datetime.now(UTC)
    settle_utc = settlement_utc_for(symbol)
    settle_ist = datetime.combine(now_utc.date(), settle_utc, UTC).astimezone(IST).strftime("%H:%M IST")

    picked = _pick_atm_straddle(tickers, spot or 0.0, expiry_mode, now_utc, asset=symbol) if spot else None

    def _leg_info(t: dict | None):
        if not t:
            return None
        q = t.get("quotes") or {}
        g = t.get("greeks") or {}
        return {
            "product_id": t.get("product_id"),
            "symbol": t.get("symbol"),
            "strike_price": num(t.get("strike_price")),
            "mark_price": round(num(t.get("mark_price")), 4),
            "best_bid": round(num(q.get("best_bid")), 4) if q.get("best_bid") is not None else None,
            "best_ask": round(num(q.get("best_ask")), 4) if q.get("best_ask") is not None else None,
            "bid_size": num(q.get("bid_size")) if q.get("bid_size") is not None else None,
            "ask_size": num(q.get("ask_size")) if q.get("ask_size") is not None else None,
            "mark_iv": round(num(q.get("mark_iv")) * 100.0, 2) if q.get("mark_iv") is not None else None,
            "delta": round(num(g.get("delta")), 4) if g.get("delta") is not None else None,
            "theta": round(num(g.get("theta")), 4) if g.get("theta") is not None else None,
            "vega": round(num(g.get("vega")), 4) if g.get("vega") is not None else None,
            "oi": round(num(t.get("oi")), 4) if t.get("oi") is not None else None,
            "volume": round(num(t.get("volume")), 4) if t.get("volume") is not None else None,
            "tick_size": num(t.get("tick_size"), 0.01),
            "contract_value": num(t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE),
        }

    atm_summary = None
    if picked:
        call_t, put_t, combined_mark = picked
        ce_info = _leg_info(call_t)
        pe_info = _leg_info(put_t)
        cv = num(call_t.get("contract_value"), DEFAULT_BTC_OPTION_CONTRACT_VALUE)
        bid_sum = round(((ce_info or {}).get("best_bid") or (ce_info or {}).get("mark_price") or 0) + ((pe_info or {}).get("best_bid") or (pe_info or {}).get("mark_price") or 0), 2)
        fee_per_btc = option_fee_per_btc(spot or 0.0, (ce_info or {}).get("mark_price") or 0.0) + option_fee_per_btc(spot or 0.0, (pe_info or {}).get("mark_price") or 0.0)
        atm_exp = _parse_symbol_expiry(call_t.get("symbol"))
        ce_lev, pe_lev = await asyncio.gather(
            public_max_leverage(call_t["symbol"]),
            public_max_leverage(put_t["symbol"]),
        )
        if ce_info is not None:
            ce_info["max_leverage"] = ce_lev
        if pe_info is not None:
            pe_info["max_leverage"] = pe_lev
        atm_summary = {
            "expiry_date": atm_exp.isoformat() if atm_exp else None,
            "strike": (ce_info or {}).get("strike_price"),
            "combined_mark_usd": combined_mark,
            "combined_bid_usd": bid_sum,
            "credit_100_lots_usd": round(combined_mark * 100 * cv, 2),
            "est_fee_100_lots_usd": round(fee_per_btc * (100 * cv), 4),
            "max_leverage_call": ce_lev,
            "max_leverage_put": pe_lev,
            "call": ce_info,
            "put": pe_info,
        }

    expiries = sorted(
        {
            d.isoformat()
            for t in tickers
            if (d := _parse_symbol_expiry(t.get("symbol")))
        }
    )
    target_exp = (atm_summary or {}).get("expiry_date") or (expiries[0] if expiries else None)
    by_strike: dict[float, dict] = {}
    for t in tickers:
        d = _parse_symbol_expiry(t.get("symbol"))
        if not d or d.isoformat() != target_exp:
            continue
        strike = num(t.get("strike_price"))
        if strike <= 0:
            continue
        row = by_strike.setdefault(strike, {"strike": strike, "call": None, "put": None})
        if str(t.get("symbol") or "").startswith("C-"):
            row["call"] = _leg_info(t)
        elif str(t.get("symbol") or "").startswith("P-"):
            row["put"] = _leg_info(t)
    chain = [by_strike[k] for k in sorted(by_strike)]

    return {
        "symbol": symbol,
        "spot_usd": round(spot, 2) if spot else None,
        "settlement_ist": settle_ist,
        "contract_count": len(tickers),
        "expiries": expiries,
        "active_expiry": target_exp,
        "atm": atm_summary,
        "chain": chain,
        "fetched_at_utc": now_utc.isoformat(),
    }


@router.get("/algos/available-margin")
async def get_available_margin(account: Account):
    """Lightweight live available margin lookup for Auto (% of capital) algo sizing previews."""
    from app.integrations.delta_exchange.client import DeltaClient
    from app.services.algo_engine import available_margin_usd
    from app.services.delta_credentials import resolve_user_delta_credentials

    creds = resolve_user_delta_credentials(account)
    if creds is None:
        return {"configured": False, "available_margin_usd": None, "max_leverage_cap": getattr(account, "max_leverage_cap", None)}
    client = DeltaClient(creds[0], creds[1])
    try:
        avail = await available_margin_usd(client)
        return {
            "configured": True,
            "available_margin_usd": avail,
            "max_leverage_cap": getattr(account, "max_leverage_cap", None),
        }
    except (httpx.HTTPError, HTTPException, ValueError, TypeError):
        return {
            "configured": True,
            "available_margin_usd": None,
            "max_leverage_cap": getattr(account, "max_leverage_cap", None),
        }


@router.get("/dashboard/ticker")
async def get_ticker():
    """Header market strip: public spot prices from the shared ticker cache (no credentials, no account data)."""
    btc, xaut = await asyncio.gather(public_btc_spot(), public_xaut_spot())
    return {"btc_spot_usd": btc, "xaut_spot_usd": xaut, "at": datetime.now(UTC).isoformat()}
