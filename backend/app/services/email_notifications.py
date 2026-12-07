"""Responsive, event-focused HTML trading & risk-action email notifications with inline charts and tailored AI."""
from __future__ import annotations

import asyncio
import html
import logging
import re
import smtplib
from datetime import UTC, datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any

import httpx
from cryptography.fernet import InvalidToken
from fastapi import HTTPException

from app.integrations.delta_exchange.client import public_btc_spot, public_xaut_spot
from app.services.delta_credentials import decrypt_secret
from app.services.email_charts import (
    render_digest_chart,
    render_lifecycle_chart,
    render_payoff_chart,
)
from app.services.nvidia_nim import (
    call_nim_with_fallback,
    load_operator_nim,
    parse_json_object,
    resolve_user_nim_credentials,
)

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30), "IST")

_EVENT_THEMES: dict[str, tuple[str, str, str]] = {
    "TRADE EXECUTED": ("#0284c7", "#e0f2fe", "#0369a1"),
    "STRADDLE EXECUTED": ("#0284c7", "#e0f2fe", "#0369a1"),
    "ACTIVE TRADE ENTERED": ("#0284c7", "#e0f2fe", "#0369a1"),
    "TAKE PROFIT HIT": ("#10b981", "#d1fae5", "#047857"),
    "BREAKEVEN LOCKED": ("#0ea5e9", "#e0f2fe", "#0369a1"),
    "TRAILING SL ACTIVE": ("#6366f1", "#e0e7ff", "#4338ca"),
    "STOP LOSS HIT": ("#ef4444", "#fee2e2", "#b91c1c"),
    "BREAKEVEN SL HIT": ("#f59e0b", "#fef3c7", "#b45309"),
    "TRAILING SL HIT": ("#f59e0b", "#fef3c7", "#b45309"),
    "BALANCE PROTECTION": ("#ef4444", "#fee2e2", "#b91c1c"),
    "POSITION CLOSED": ("#475569", "#f1f5f9", "#334155"),
    "SCHEDULED EXIT": ("#475569", "#f1f5f9", "#334155"),
    "ALGO ERROR": ("#dc2626", "#fee2e2", "#b91c1c"),
    "EMERGENCY STOP": ("#dc2626", "#fee2e2", "#b91c1c"),
    "ACCOUNT DIGEST": ("#2563eb", "#dbeafe", "#1d4ed8"),
    "TEST NOTIFICATION": ("#2563eb", "#dbeafe", "#1d4ed8"),
}


def _event_category(event_type: str) -> str:
    ev = (event_type or "").upper().strip()
    if ev in {"TEST NOTIFICATION"}:
        return "test"
    if ev in {"ACCOUNT DIGEST"}:
        return "digest"
    if ev in {"ALGO ERROR", "EMERGENCY STOP"}:
        return "incident"
    if ev in {"BREAKEVEN LOCKED", "TRAILING SL ACTIVE"}:
        return "protection_lock"
    if ev in {
        "TAKE PROFIT HIT",
        "STOP LOSS HIT",
        "BREAKEVEN SL HIT",
        "TRAILING SL HIT",
        "BALANCE PROTECTION",
        "POSITION CLOSED",
        "SCHEDULED EXIT",
    }:
        return "exit"
    return "entry"


def _detect_asset(
    positions: list[dict[str, Any]] | None,
    title: str = "",
    subtitle: str = "",
    details: dict[str, Any] | None = None,
) -> str:
    blobs = [title, subtitle]
    for p in positions or []:
        blobs.append(str(p.get("symbol") or p.get("product_symbol") or ""))
    for k, v in (details or {}).items():
        blobs.append(f"{k} {v}")
    joined = " ".join(blobs).upper()
    if "XAUT" in joined or "GOLD" in joined:
        return "XAUT"
    if "XAUUSD" in joined:
        return "XAUUSD"
    return "BTC"


def resolve_user_smtp(account) -> dict[str, Any] | None:
    """Return decrypted user-specific SMTP config for an account if enabled & configured."""
    if account is None:
        return None
    if not getattr(account, "smtp_enabled", False):
        return None
    host = (getattr(account, "smtp_host", None) or "").strip()
    if not host:
        return None
    port = int(getattr(account, "smtp_port", None) or 587)
    user = (getattr(account, "smtp_user", None) or "").strip()
    pw_enc = getattr(account, "smtp_password_encrypted", None)
    password = ""
    if pw_enc:
        try:
            password = decrypt_secret(pw_enc) or ""
        except (InvalidToken, ValueError):
            logger.warning("Could not decrypt SMTP password for user_id=%s", getattr(account, "id", None))
            return None
    from_addr = (getattr(account, "smtp_from", None) or user).strip()
    to_addr = (getattr(account, "smtp_to", None) or getattr(account, "email", None) or "").strip()
    if not to_addr:
        return None
    use_tls = bool(getattr(account, "smtp_use_tls", True))
    return {
        "host": host,
        "port": port,
        "user": user,
        "password": password,
        "from_addr": from_addr or to_addr,
        "to_addr": to_addr,
        "use_tls": use_tls,
    }


def _fmt_money(val: float | None, *, signed: bool = False) -> str:
    if val is None:
        return "—"
    if signed:
        sign = "+" if val > 0 else ("-" if val < 0 else "")
        return f"{sign}${abs(val):,.2f}"
    return f"${val:,.2f}"


def _compute_pnl_behavior_and_confidence(
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
    *,
    asset: str = "BTC",
) -> dict[str, Any]:
    """Compute P&L behavior across spot shocks & time horizons, confidence %, and exact TP/SL bounds."""
    if not positions or not spot_usd or spot_usd <= 0:
        return {
            "rows": [],
            "confidence_pct": 62,
            "confidence_label": "Moderate",
            "spot_breakeven": None,
            "tp_sl_summary": "Hard SL -$50.00 · Breakeven Lock +$10.00 · Trailing SL +$20.00 / -50% trail · Take Profit +$40.00.",
            "behavior_summary": f"Short option P&L increases as time to expiry shrinks (theta decay) while {asset} holds near the ATM strike, and turns negative if spot expands beyond ±1.5%–2.0%.",
        }

    total_upnl = sum(float(p.get("unrealized_pnl_usd") or 0) for p in positions)
    net_delta = sum(float((p.get("greeks") or {}).get("delta") or 0) for p in positions)
    total_credit = sum(
        float(p.get("entry_price") or 0) * abs(float(p.get("size") or 0)) * float(p.get("contract_value") or 0.001)
        for p in positions
        if float(p.get("size") or 0) < 0
    )

    parsed_legs: list[tuple[str, float, float, float, float]] = []
    for p in positions:
        sym = str(p.get("symbol") or p.get("product_symbol") or "")
        m = re.match(r"^([CP])-(BTC|XAUT)-(\d+)-", sym.upper())
        if not m:
            continue
        opt_type = m.group(1)
        strike = float(m.group(3))
        sz = float(p.get("size") or 0)
        entry_px = float(p.get("entry_price") or 0)
        cv = float(p.get("contract_value") or 0.001)
        parsed_legs.append((opt_type, strike, sz, entry_px, cv))

    rows: list[dict[str, Any]] = []
    for pct in (-2.0, -1.0, 0.0, 1.0, 2.0):
        shock_spot = round(spot_usd * (1.0 + pct / 100.0), 2)
        ds = shock_spot - spot_usd
        now_pnl = round(total_upnl + net_delta * ds, 2)
        if parsed_legs:
            exp_pnl_val = 0.0
            for opt_type, strike, sz, entry_px, cv in parsed_legs:
                intrinsic = max(0.0, shock_spot - strike) if opt_type == "C" else max(0.0, strike - shock_spot)
                if sz < 0:
                    exp_pnl_val += (entry_px - intrinsic) * abs(sz) * cv
                else:
                    exp_pnl_val += (intrinsic - entry_px) * abs(sz) * cv
            exp_pnl = round(exp_pnl_val, 2)
            mid_pnl = round((now_pnl + exp_pnl) / 2.0, 2)
        else:
            exp_pnl = now_pnl
            mid_pnl = now_pnl
        rows.append(
            {
                "pct": pct,
                "label": f"{pct:+.0f}%" if pct != 0 else "0% (Flat)",
                "spot_usd": shock_spot,
                "now_pnl": now_pnl,
                "mid_pnl": mid_pnl,
                "expiry_pnl": exp_pnl,
            }
        )

    conf = 68
    if total_credit > 0:
        pnl_ratio = total_upnl / total_credit
        if pnl_ratio >= 0.2:
            conf += 10
        elif pnl_ratio <= -0.3:
            conf -= 14
        elif pnl_ratio < 0:
            conf -= 6
    if parsed_legs:
        avg_strike = sum(leg[1] for leg in parsed_legs) / len(parsed_legs)
        dist_pct = abs(spot_usd - avg_strike) / avg_strike * 100.0 if avg_strike > 0 else 0.0
        if dist_pct <= 0.6:
            conf += 8
        elif dist_pct >= 1.5:
            conf -= 12
    conf = max(35, min(88, conf))
    conf_label = "High" if conf >= 75 else ("Moderate-High" if conf >= 65 else ("Moderate" if conf >= 50 else "Low / Cautious"))

    spot_be = None
    if parsed_legs and total_credit > 0:
        avg_strike = sum(leg[1] for leg in parsed_legs) / len(parsed_legs)
        total_qty = sum(abs(leg[2]) * leg[4] for leg in parsed_legs) / max(1, len(parsed_legs))
        pts_cushion = (total_credit / total_qty) if total_qty > 0 else 0.0
        if pts_cushion > 0:
            spot_be = f"${avg_strike - pts_cushion:,.0f} – ${avg_strike + pts_cushion:,.0f}"

    if total_credit > 0:
        tp_rec = round(max(10.0, total_credit * 0.50), 2)
        hard_sl = round(max(12.0, total_credit * 0.50), 2)
        be_act = round(max(3.0, tp_rec * 0.20), 2)
        trail_act = round(max(4.0, tp_rec * 0.20), 2)
        tp_sl_summary = (
            f"Take Profit: +${tp_rec:.2f} · Hard Stop Loss: -${hard_sl:.2f} · "
            f"Breakeven Lock: +${be_act:.2f} (+$1.00 floor) · Trailing SL: +${trail_act:.2f} (50% Peak trail)"
            f"{f' · {asset} Breakevens: {spot_be}' if spot_be else ''}."
        )
    else:
        tp_sl_summary = "Hard SL -$50.00 · Breakeven Lock +20% TP (+$1.00 floor) · Trailing SL +20% TP / 50% Peak trail."

    exp_rem = next((str(p.get("expiry_remaining")) for p in positions if p.get("expiry_remaining")), "expiry")
    behavior_summary = (
        f"As time passes toward {exp_rem}, theta decay pushes P&L higher while {asset} holds near strike"
        f"{f' ({spot_be})' if spot_be else ''}; ±1% holds near breakeven mid-session while ±2% expands gamma risk."
    )
    return {
        "rows": rows,
        "confidence_pct": conf,
        "confidence_label": conf_label,
        "spot_breakeven": spot_be,
        "tp_sl_summary": tp_sl_summary,
        "behavior_summary": behavior_summary,
    }


def _fallback_ai_analysis(
    *,
    category: str,
    event_type: str,
    title: str,
    subtitle: str,
    asset: str,
    pnl_usd: float | None,
    fees_usd: float | None,
    peak_pnl_usd: float | None,
    floor_pnl_usd: float | None,
    spot_usd: float | None,
    positions: list[dict[str, Any]] | None,
    configured_model: str | None = None,
) -> dict[str, Any]:
    spot_txt = f"${spot_usd:,.2f}" if spot_usd else "unavailable"
    net_after_fees = (pnl_usd - fees_usd) if (pnl_usd is not None and fees_usd is not None) else pnl_usd
    model_label = configured_model or "nvidia/nemotron-3.5-bolt-e4b"

    if category == "test":
        return {"category": "test", "source": "SMTP Verification", "next_steps": []}

    if category == "incident":
        is_estop = "EMERGENCY" in event_type.upper()
        pos_cnt = len(positions or [])
        return {
            "category": "incident",
            "source": f"Operational Risk Engine ({model_label})",
            "model": f"Quantitative Risk Engine · {model_label}",
            "confidence_pct": 85 if pos_cnt == 0 else 45,
            "confidence_label": "Contained" if pos_cnt == 0 else "Attention Needed",
            "sections": [
                ("Incident Root Cause", subtitle or f"{event_type} triggered on {title}."),
                (
                    "Current Exposure & Safety",
                    f"{pos_cnt} position(s) reported at check time ({asset} spot {spot_txt}). "
                    + ("Emergency Stop switched trading mode to Close-Only / Halted." if is_estop else "Confirm open orders and position state on Delta Exchange before re-enabling automation."),
                ),
            ],
            "next_steps": [
                "Inspect System Health and Algo Logs for the exact exchange/API error code.",
                "Verify Delta Exchange India open orders & positions tab has no unintended legs.",
                "Confirm API IP whitelist and margin availability before resuming live trading.",
            ],
        }

    if category == "exit":
        gross_txt = _fmt_money(pnl_usd, signed=True)
        fees_txt = _fmt_money(fees_usd)
        net_txt = _fmt_money(net_after_fees, signed=True)
        capture_note = ""
        if peak_pnl_usd is not None and peak_pnl_usd > 0 and pnl_usd is not None:
            pct_cap = round((pnl_usd / peak_pnl_usd) * 100.0, 1)
            capture_note = f" Realized gross captured {pct_cap}% of the {_fmt_money(peak_pnl_usd, signed=True)} peak."
        fee_warn = ""
        if pnl_usd is not None and fees_usd is not None and pnl_usd > 0 and net_after_fees is not None and net_after_fees <= 0:
            fee_warn = f" Note: positive gross ({gross_txt}) turned negative after round-trip fees ({fees_txt}), indicating the exit floor was tight relative to fee drag."
        conf = 78 if (net_after_fees or 0) > 0 else (58 if (pnl_usd or 0) > 0 else 44)
        conf_lbl = "Profitable Close" if (net_after_fees or 0) > 0 else ("Fee-Negative Close" if (pnl_usd or 0) > 0 else "Loss Contained")
        return {
            "category": "exit",
            "source": f"Post-Trade Review Engine ({model_label})",
            "model": f"Quantitative Post-Trade Review · {model_label}",
            "confidence_pct": conf,
            "confidence_label": conf_lbl,
            "sections": [
                ("Exit Outcome Summary", f"{event_type} closed all legs at {gross_txt} gross ({net_txt} net after {fees_txt} est. fees) with {asset} spot around {spot_txt}.{capture_note}"),
                ("Execution & Fee Efficiency", f"Trigger condition: {subtitle}.{fee_warn}" if subtitle else f"Exit executed cleanly.{fee_warn}"),
            ],
            "next_steps": [
                "Ensure Breakeven / Trailing floors exceed estimated round-trip fees plus minimum buffer before locking exits." if fee_warn else "Log realized P&L and slippage in Trade History.",
                f"Review {asset} intraday volatility around exit time before scheduling the next cycle.",
                "Confirm wallet free margin and Delta API orders tab are clean.",
            ],
        }

    if category == "protection_lock":
        cushion = round((pnl_usd or 0.0) - (floor_pnl_usd or 0.0), 2) if (pnl_usd is not None and floor_pnl_usd is not None) else None
        cushion_txt = f" Cushion above floor: {_fmt_money(cushion, signed=True)}." if cushion is not None else ""
        return {
            "category": "protection_lock",
            "source": f"Protection Monitor ({model_label})",
            "model": f"Quantitative Protection Engine · {model_label}",
            "confidence_pct": 76 if (floor_pnl_usd or 0) > (fees_usd or 0) else 64,
            "confidence_label": "Profit Protected",
            "sections": [
                ("Locked Floor & Cushion", f"Protective floor is now locked at {_fmt_money(floor_pnl_usd, signed=True)} with current open P&L at {_fmt_money(pnl_usd, signed=True)} (peak {_fmt_money(peak_pnl_usd, signed=True)}).{cushion_txt}"),
                (f"{asset} Risk Outlook", f"{asset} spot is at {spot_txt}. As long as spot stays range-bound, theta decay continues lifting open P&L and ratcheting the trailing floor upward."),
            ],
            "next_steps": [
                f"Hold open legs while P&L remains above {_fmt_money(floor_pnl_usd, signed=True)}; automated monitor polls every cycle.",
                "Avoid manual overrides unless spot breaks aggressively outside option strikes.",
            ],
        }

    # Entry / Open position
    quant = _compute_pnl_behavior_and_confidence(positions, spot_usd, asset=asset)
    total_credit_est = sum(
        float(p.get("entry_price") or 0) * abs(float(p.get("size") or 0)) * float(p.get("contract_value") or 0.001)
        for p in (positions or [])
        if float(p.get("size") or 0) < 0
    )
    exp_str = next((str(p.get("expiry_remaining")) for p in (positions or []) if p.get("expiry_remaining")), "expiry")
    if total_credit_est > 0:
        trade_pred = (
            f"Verdict: HOLD & MONITOR. Expected theta capture over {exp_str} is "
            f"+${round(total_credit_est * 0.25, 2):.2f} to +${round(total_credit_est * 0.60, 2):.2f} "
            f"(~25%–60% of ${total_credit_est:.2f} credit) if {asset} holds near {spot_txt}."
        )
    else:
        trade_pred = f"Verdict: MONITOR. Track {asset} spot ({spot_txt}) vs entry levels over {exp_str}."
    return {
        "category": "entry",
        "source": f"Quantitative Risk Engine ({model_label})",
        "model": f"Quantitative Risk Engine · {model_label}",
        "confidence_pct": quant["confidence_pct"],
        "confidence_label": quant["confidence_label"],
        "pnl_matrix": quant["rows"],
        "sections": [
            (f"Current {asset} Price & Strike Positioning", f"{asset} spot is near {spot_txt}. Monitor ±1.0% spot expansion from ATM strike as the primary gamma threshold."),
            ("P&L vs. Time & Spot Behavior", quant["behavior_summary"]),
            ("Trade Trajectory & Verdict", trade_pred),
            ("Risk Guardrails", quant["tp_sl_summary"]),
        ],
        "next_steps": [
            "Confirm both option legs are filled and Balance Protection / Trailing SL is armed.",
            f"Watch {asset} spot relative to strike breakevens ({quant['spot_breakeven'] or '±1.2%'}).",
            "Allow Breakeven Lock and Trailing SL to manage upside lock-in automatically.",
        ],
    }


async def _generate_email_ai_analysis(
    account,
    *,
    category: str,
    asset: str,
    event_type: str,
    title: str,
    subtitle: str,
    mode: str,
    pnl_usd: float | None,
    fees_usd: float | None,
    peak_pnl_usd: float | None,
    floor_pnl_usd: float | None,
    spot_usd: float | None,
    details: dict[str, Any] | None,
    positions: list[dict[str, Any]] | None,
) -> dict[str, Any]:
    if category == "test":
        return {"category": "test", "source": "SMTP Verification", "next_steps": []}

    api_key, model = resolve_user_nim_credentials(account) if account is not None else (None, "")
    quant = _compute_pnl_behavior_and_confidence(positions, spot_usd, asset=asset) if category == "entry" else None
    if not api_key:
        return _fallback_ai_analysis(
            category=category,
            event_type=event_type,
            title=title,
            subtitle=subtitle,
            asset=asset,
            pnl_usd=pnl_usd,
            fees_usd=fees_usd,
            peak_pnl_usd=peak_pnl_usd,
            floor_pnl_usd=floor_pnl_usd,
            spot_usd=spot_usd,
            positions=positions,
            configured_model=model,
        )

    pos_summary = [
        {
            "symbol": p.get("symbol") or p.get("product_symbol"),
            "side": p.get("side") or ("short" if float(p.get("size") or 0) < 0 else "long"),
            "size": p.get("size"),
            "entry_price": p.get("entry_price"),
            "mark_price": p.get("mark_price"),
            "pnl_usd": p.get("unrealized_pnl_usd"),
            "entry_spot_usd": p.get("entry_spot_usd"),
            "expiry_remaining": p.get("expiry_remaining"),
            "greeks": p.get("greeks"),
        }
        for p in (positions or [])[:6]
    ]
    ctx: dict[str, Any] = {
        "category": category,
        "event_type": event_type,
        "asset": asset,
        "title": title,
        "subtitle": subtitle,
        "mode": mode,
        f"{asset.lower()}_spot_usd": spot_usd,
        "pnl_usd": pnl_usd,
        "est_roundtrip_fees_usd": fees_usd,
        "net_after_fees_usd": round(pnl_usd - fees_usd, 2) if (pnl_usd is not None and fees_usd is not None) else None,
        "peak_pnl_usd": peak_pnl_usd,
        "locked_floor_usd": floor_pnl_usd,
        "details": details or {},
        "positions": pos_summary,
    }
    if quant is not None:
        ctx["quant_pnl_matrix"] = quant["rows"]
        ctx["quant_spot_breakeven"] = quant["spot_breakeven"]

    if category == "exit":
        sys_prompt = (
            f"You are an institutional {asset} derivatives post-trade analyst. The trade is ALREADY CLOSED. "
            "Do NOT predict future expiry P&L or say HOLD. Focus strictly on what happened, exit efficiency, fee impact, and tuning. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100 execution quality score), "confidence_label" (e.g. "Profitable Close", "Fee-Negative Close", "Risk Contained"), '
            '"outcome_summary" (2 concise sentences on why the exit triggered and entry vs exit prices), '
            '"execution_efficiency" (2 concise sentences comparing gross P&L, peak P&L capture %, locked floor, and round-trip fee impact), '
            '"next_steps" (array of 3 short concrete post-trade improvements).'
        )
        user_msg = f"Review this CLOSED trade exit:\n{ctx}"
    elif category == "protection_lock":
        sys_prompt = (
            f"You are an institutional {asset} options risk manager. A protective profit floor just locked/ratcheted on an open position. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100 safety score), "confidence_label" ("Profit Protected" / "Tight Cushion"), '
            '"cushion_analysis" (2 sentences comparing current P&L, locked floor, fees, and exact dollar cushion), '
            '"ratchet_outlook" (2 sentences on spot distance and likelihood of further trailing ratchet vs pullback), '
            '"next_steps" (array of 2-3 short monitoring actions).'
        )
        user_msg = f"Analyze this profit floor lock event:\n{ctx}"
    elif category == "incident":
        sys_prompt = (
            "You are a trading infrastructure & risk reliability engineer. An operational error or Emergency Stop occurred. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100 containment score), "confidence_label" ("Contained" / "Action Required"), '
            '"root_cause" (2 sentences explaining the error or emergency trigger in plain terms), '
            '"exposure_status" (2 sentences confirming whether open positions remain exposed or closed), '
            '"next_steps" (array of 3 immediate verification steps).'
        )
        user_msg = f"Diagnose this trading incident:\n{ctx}"
    else:  # entry
        sys_prompt = (
            f"You are an institutional {asset} options strategist for Delta Exchange India. A trade was just entered or actively analyzed. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100), "confidence_label" ("High"/"Moderate-High"/"Moderate"/"Cautious"), '
            '"spot_analysis" (2 concise sentences on current spot, strike distance & gamma exposure), '
            '"pnl_behavior" (2 sentences on theta decay pace and quant_pnl_matrix breakevens), '
            '"verdict" (2 sentences stating expected P&L range and explicit HOLD/MONITOR verdict), '
            '"risk_guardrails" (1-2 sentences citing exact Hard SL, TP, Breakeven, and Trailing SL numbers), '
            '"next_steps" (array of 3 concise actionable bullets).'
        )
        user_msg = f"Analyze this live {asset} entry/open trade:\n{ctx}"

    try:
        used_model, _, raw_message, _ = await asyncio.wait_for(
            call_nim_with_fallback(
                api_key=api_key,
                primary_model=model,
                messages=[{"role": "system", "content": sys_prompt}, {"role": "user", "content": user_msg}],
                temperature=0.2,
                max_tokens=800,
                require_json=True,
            ),
            timeout=20.0,
        )
        _, parsed_obj = parse_json_object(raw_message)
        parsed = parsed_obj or {}
        steps = [str(s).strip() for s in (parsed.get("next_steps") or []) if str(s).strip()]
        try:
            conf_pct = max(5, min(99, int(parsed.get("confidence_pct") or 70)))
        except (TypeError, ValueError):
            conf_pct = 70
        conf_lbl = str(parsed.get("confidence_label") or "Verified").strip()

        sections: list[tuple[str, str]] = []
        if category == "exit":
            if parsed.get("outcome_summary"):
                sections.append(("Exit Outcome Summary", str(parsed["outcome_summary"]).strip()))
            if parsed.get("execution_efficiency"):
                sections.append(("Execution & Fee Efficiency", str(parsed["execution_efficiency"]).strip()))
        elif category == "protection_lock":
            if parsed.get("cushion_analysis"):
                sections.append(("Locked Floor & Cushion", str(parsed["cushion_analysis"]).strip()))
            if parsed.get("ratchet_outlook"):
                sections.append((f"{asset} Risk & Ratchet Outlook", str(parsed["ratchet_outlook"]).strip()))
        elif category == "incident":
            if parsed.get("root_cause"):
                sections.append(("Incident Root Cause", str(parsed["root_cause"]).strip()))
            if parsed.get("exposure_status"):
                sections.append(("Current Exposure & Safety", str(parsed["exposure_status"]).strip()))
        else:
            if parsed.get("spot_analysis"):
                sections.append((f"Current {asset} Price & Strike Positioning", str(parsed["spot_analysis"]).strip()))
            if parsed.get("pnl_behavior"):
                sections.append(("P&L vs. Time & Spot Behavior", str(parsed["pnl_behavior"]).strip()))
            if parsed.get("verdict"):
                sections.append(("Trade Trajectory & Verdict", str(parsed["verdict"]).strip()))
            if parsed.get("risk_guardrails"):
                sections.append(("Risk Guardrails", str(parsed["risk_guardrails"]).strip()))

        if sections and steps:
            out: dict[str, Any] = {
                "category": category,
                "source": f"NVIDIA NIM ({used_model})",
                "model": f"NVIDIA NIM · {used_model}",
                "confidence_pct": conf_pct,
                "confidence_label": conf_lbl,
                "sections": sections,
                "next_steps": steps[:4],
            }
            if quant is not None:
                out["pnl_matrix"] = quant["rows"]
            return out
    except (httpx.HTTPError, HTTPException, TimeoutError, ValueError, TypeError, KeyError) as exc:
        logger.debug("Email AI analysis fallback used (%s): %s", type(exc).__name__, exc)

    return _fallback_ai_analysis(
        category=category,
        event_type=event_type,
        title=title,
        subtitle=subtitle,
        asset=asset,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        positions=positions,
        configured_model=model,
    )


def _build_kpi_items(
    *,
    category: str,
    asset: str,
    pnl_usd: float | None,
    fees_usd: float | None,
    net_after_fees: float | None,
    peak_pnl_usd: float | None,
    floor_pnl_usd: float | None,
    spot_usd: float | None,
    positions: list[dict[str, Any]] | None,
    details: dict[str, Any],
) -> list[tuple[str, str, str]]:
    """Return (label, value, hex_color) cards specific to this email category."""
    pnl_col = "#10b981" if (pnl_usd or 0) > 0 else ("#ef4444" if (pnl_usd or 0) < 0 else "#475569")
    net_col = "#10b981" if (net_after_fees or 0) > 0 else ("#ef4444" if (net_after_fees or 0) < 0 else "#475569")
    spot_txt = f"${spot_usd:,.2f}" if spot_usd else "—"

    if category == "test":
        return [
            ("SMTP Status", "Connected", "#10b981"),
            ("Recipient", str(details.get("Recipient") or "Configured"), "#0f172a"),
            ("TLS Security", str(details.get("TLS") or "Enabled"), "#0284c7"),
        ]
    if category == "incident":
        return [
            ("Open / Affected", f"{len(positions or [])} leg(s)", "#dc2626" if positions else "#0f172a"),
            (f"{asset} Spot", spot_txt, "#0f172a"),
            ("Unrealized P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
        ]
    if category == "digest":
        items = [
            ("Wallet Balance", str(details.get("Wallet Balance") or "—").split(" ")[0], "#0f172a"),
            ("Open P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
            ("Today Net", str(details.get("_today_net") or _fmt_money(pnl_usd, signed=True)), "#10b981" if "+" in str(details.get("_today_net") or "") else "#0f172a"),
            ("Yesterday Net", str(details.get("_yest_net") or "—"), "#475569"),
            ("Today Fees", _fmt_money(fees_usd), "#475569"),
            (f"{asset} Spot", spot_txt, "#0f172a"),
        ]
        return items
    if category == "exit":
        return [
            ("Realized Gross", _fmt_money(pnl_usd, signed=True), pnl_col),
            ("Est. Fees", _fmt_money(fees_usd), "#475569"),
            ("Net After Fees", _fmt_money(net_after_fees, signed=True), net_col),
            ("Peak P&L", _fmt_money(peak_pnl_usd, signed=True), "#10b981"),
            ("Trigger Floor", _fmt_money(floor_pnl_usd, signed=True), "#b45309" if (floor_pnl_usd or 0) >= 0 else "#ef4444"),
            (f"Exit {asset} Spot", spot_txt, "#0f172a"),
        ]
    if category == "protection_lock":
        cushion = round((pnl_usd or 0.0) - (floor_pnl_usd or 0.0), 2) if (pnl_usd is not None and floor_pnl_usd is not None) else None
        return [
            ("Open P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
            ("Locked Floor", _fmt_money(floor_pnl_usd, signed=True), "#0284c7"),
            ("Peak P&L", _fmt_money(peak_pnl_usd, signed=True), "#10b981"),
            ("Floor Cushion", _fmt_money(cushion, signed=True), "#10b981" if (cushion or 0) > 0 else "#f59e0b"),
            ("Est. Fees", _fmt_money(fees_usd), "#475569"),
            (f"{asset} Spot", spot_txt, "#0f172a"),
        ]
    # entry
    return [
        ("Open P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
        ("Est. Fees", _fmt_money(fees_usd), "#475569"),
        ("Hard SL Floor", _fmt_money(floor_pnl_usd, signed=True), "#ef4444" if (floor_pnl_usd or 0) < 0 else "#0f172a"),
        (f"Entry {asset} Spot", spot_txt, "#0f172a"),
    ]


def build_action_email_bundle(
    *,
    event_type: str,
    title: str,
    subtitle: str,
    mode: str = "LIVE",
    pnl_usd: float | None = None,
    fees_usd: float | None = None,
    peak_pnl_usd: float | None = None,
    floor_pnl_usd: float | None = None,
    spot_usd: float | None = None,
    details: dict[str, Any] | None = None,
    positions: list[dict[str, Any]] | None = None,
    ai_analysis: dict[str, Any] | None = None,
    account_name: str = "Trader",
    charts: list[tuple[str, bytes, str]] | None = None,
) -> tuple[str, str, str, list[tuple[str, bytes, str]]]:
    """Build (subject, plain_text, responsive_html, inline_charts) tailored to event_type."""
    now_ist = datetime.now(UTC).astimezone(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    category = _event_category(event_type)
    asset = _detect_asset(positions, title, subtitle, details)
    accent, pill_bg, pill_fg = _EVENT_THEMES.get(event_type.upper(), ("#2563eb", "#dbeafe", "#1d4ed8"))
    net_after_fees = round(pnl_usd - fees_usd, 2) if (pnl_usd is not None and fees_usd is not None) else None
    subject = f"[Delta Research · {mode.upper()}] {event_type}: {title}"

    raw_details = dict(details or {})
    kpi_items = _build_kpi_items(
        category=category,
        asset=asset,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        net_after_fees=net_after_fees,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        positions=positions,
        details=raw_details,
    )
    visible_details = {k: v for k, v in raw_details.items() if not str(k).startswith("_")}

    ai = ai_analysis or _fallback_ai_analysis(
        category=category,
        event_type=event_type,
        title=title,
        subtitle=subtitle,
        asset=asset,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        positions=positions,
    )

    # Auto-generate inline chart matching this category if none passed explicitly
    inline_charts: list[tuple[str, bytes, str]] = list(charts or [])
    if not inline_charts:
        if category == "entry":
            png = render_payoff_chart(positions, spot_usd, asset=asset, floor_usd=floor_pnl_usd)
            if png:
                inline_charts.append(("chart_main", png, f"{asset} Payoff at Expiry vs Spot"))
        elif category == "exit":
            png = render_lifecycle_chart(
                pnl_usd=pnl_usd,
                fees_usd=fees_usd,
                peak_pnl_usd=peak_pnl_usd,
                floor_pnl_usd=floor_pnl_usd,
                title="TRADE P&L LIFECYCLE & FEE IMPACT",
            )
            if png:
                inline_charts.append(("chart_main", png, "Trade P&L Lifecycle vs Peak, Floor & Fees"))
        elif category == "protection_lock":
            png = render_lifecycle_chart(
                pnl_usd=pnl_usd,
                fees_usd=fees_usd,
                peak_pnl_usd=peak_pnl_usd,
                floor_pnl_usd=floor_pnl_usd,
                title="PROTECTION FLOOR & PROFIT CUSHION",
            )
            if png:
                inline_charts.append(("chart_main", png, "Locked Profit Floor vs Open P&L"))

    # Plain-text version
    text_lines = [
        f"Delta Research — {event_type} ({mode.upper()})",
        f"Time: {now_ist} | Account: {account_name}",
        f"{title}",
        subtitle,
        "",
    ]
    for k_lbl, k_val, _ in kpi_items:
        text_lines.append(f"{k_lbl}: {k_val}")
    for k, v in visible_details.items():
        text_lines.append(f"{k}: {v}")
    if ai.get("sections"):
        text_lines.append("")
        text_lines.append(f"AI Analysis ({ai.get('source', 'Risk Engine')}):")
        for s_title, s_body in ai["sections"]:
            text_lines.append(f"- {s_title}: {s_body}")
    if ai.get("next_steps"):
        text_lines.append("Recommended Actions:")
        for st in ai["next_steps"]:
            text_lines.append(f"  * {st}")
    plain = "\n".join(text_lines)

    # Responsive KPI cards using fluid inline-block divs (2x2 for 4 cards, 3x2 for 6 cards on desktop; 2-col on mobile)
    kpi_desktop_w = "47%" if len(kpi_items) in (2, 4) else "31%"
    kpi_cards_html = "".join(
        f'<div class="kpi-card" style="display:inline-block;vertical-align:top;width:{kpi_desktop_w};min-width:130px;margin:4px 1%;box-sizing:border-box;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:11px 12px;text-align:left;">'
        f'<div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">{html.escape(k_lbl)}</div>'
        f'<div style="font-size:16px;font-weight:700;color:{k_col};margin-top:4px;word-break:break-word;">{html.escape(k_val)}</div>'
        f"</div>"
        for k_lbl, k_val, k_col in kpi_items
    )

    # Embedded chart HTML
    charts_html = ""
    if inline_charts:
        chart_blocks = "".join(
            f"""
            <div style="margin-top:8px;">
              <img class="chart-img" src="cid:{html.escape(cid)}" alt="{html.escape(alt)}" style="width:100%;max-width:632px;height:auto;display:block;border:1px solid #e2e8f0;border-radius:8px;" />
            </div>
            """
            for cid, _, alt in inline_charts
        )
        charts_html = f'<tr><td class="pad-section" style="padding:10px 20px;">{chart_blocks}</td></tr>'

    # Event-specific Positions section (responsive cards — never overflows mobile)
    positions_html = ""
    if positions:
        if category == "exit":
            pos_heading = f"Closed Legs ({len(positions)})"
            px_label = "Exit/Mark"
            pnl_label = "Realized P&L"
        elif category == "protection_lock":
            pos_heading = f"Protected Positions ({len(positions)})"
            px_label = "Mark"
            pnl_label = "Open P&L"
        elif category == "incident":
            pos_heading = f"Affected Positions ({len(positions)})"
            px_label = "Mark"
            pnl_label = "Open P&L"
        else:
            pos_heading = f"Open Positions ({len(positions)})"
            px_label = "Mark"
            pnl_label = "Open P&L"

        pos_cards = []
        for p in positions:
            sym = html.escape(str(p.get("symbol") or p.get("product_symbol") or "—"))
            sz = float(p.get("size") or 0)
            side = "LONG" if sz > 0 else ("SHORT" if sz < 0 else "FLAT")
            side_bg = "#d1fae5" if sz > 0 else "#fee2e2"
            side_col = "#047857" if sz > 0 else "#b91c1c"
            entry_px = p.get("entry_price")
            mark_px = p.get("mark_price")
            entry_spot = p.get("entry_spot_usd")
            exp_rem = html.escape(str(p.get("expiry_remaining") or ""))
            upnl = p.get("unrealized_pnl_usd")
            upnl_val = float(upnl) if upnl is not None else 0.0
            upnl_col = "#10b981" if upnl_val > 0 else ("#ef4444" if upnl_val < 0 else "#64748b")

            meta_parts = [f"{abs(sz):g} lots"]
            if entry_px is not None:
                meta_parts.append(f"Entry ${float(entry_px):,.2f}")
            if mark_px is not None:
                meta_parts.append(f"{px_label} ${float(mark_px):,.2f}")
            if entry_spot:
                meta_parts.append(f"Entry Spot ${float(entry_spot):,.0f}")
            if exp_rem and category != "exit":
                meta_parts.append(f"Exp {exp_rem}")

            pos_cards.append(
                f"""
                <table width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #e2e8f0;background:#ffffff;">
                  <tr>
                    <td style="padding:10px 12px;vertical-align:top;">
                      <div style="font-size:13px;font-weight:700;color:#0f172a;word-break:break-word;">
                        {sym}
                        <span style="display:inline-block;margin-left:6px;padding:2px 6px;border-radius:4px;background:{side_bg};color:{side_col};font-size:10px;font-weight:700;">{side}</span>
                      </div>
                      <div style="font-size:12px;color:#475569;margin-top:4px;line-height:1.4;">{html.escape(" · ".join(meta_parts))}</div>
                    </td>
                    <td align="right" style="padding:10px 12px;vertical-align:middle;white-space:nowrap;">
                      <div style="font-size:10px;color:#64748b;text-transform:uppercase;">{pnl_label}</div>
                      <div style="font-size:14px;font-weight:700;color:{upnl_col};margin-top:2px;">{_fmt_money(upnl_val, signed=True)}</div>
                    </td>
                  </tr>
                </table>
                """
            )
        positions_html = f"""
        <tr>
          <td class="pad-section" style="padding:10px 20px;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:8px;">
              {pos_heading}
            </div>
            <div style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
              {"".join(pos_cards)}
            </div>
          </td>
        </tr>
        """

    # Execution / Event Parameters table (2-column compact)
    detail_rows_html = "".join(
        f"""
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:12px;width:36%;vertical-align:top;">{html.escape(str(k))}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:12px;font-weight:600;word-break:break-word;">{html.escape(str(v))}</td>
        </tr>
        """
        for k, v in visible_details.items()
    )
    details_section_title = {
        "exit": "Exit & Realization Details",
        "protection_lock": "Protection Configuration",
        "incident": "Incident Telemetry",
        "digest": "Account & Daily Summary",
        "test": "SMTP Configuration",
    }.get(category, "Execution & Risk Parameters")

    # Optional spot/time matrix (ONLY for active/entry positions)
    pnl_matrix_html = ""
    matrix_rows = ai.get("pnl_matrix") or []
    if matrix_rows and category == "entry":
        m_rows_html = "".join(
            f"""
            <tr>
              <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:600;color:#0f172a;">{html.escape(str(mr["label"]))} (${mr["spot_usd"]:,.0f})</td>
              <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;text-align:right;color:{'#10b981' if mr['now_pnl'] >= 0 else '#ef4444'};">{_fmt_money(mr["now_pnl"], signed=True)}</td>
              <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;text-align:right;color:{'#10b981' if mr['mid_pnl'] >= 0 else '#ef4444'};">{_fmt_money(mr["mid_pnl"], signed=True)}</td>
              <td style="padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;text-align:right;color:{'#10b981' if mr['expiry_pnl'] >= 0 else '#ef4444'};">{_fmt_money(mr["expiry_pnl"], signed=True)}</td>
            </tr>
            """
            for mr in matrix_rows
        )
        pnl_matrix_html = f"""
        <div style="margin:10px 0;">
          <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#475569;margin-bottom:6px;">
            Estimated P&amp;L vs. {asset} Spot &amp; Time Decay
          </div>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;border-collapse:collapse;">
            <tr style="background:#f1f5f9;">
              <th align="left" style="padding:6px 8px;font-size:10px;color:#475569;border-bottom:1px solid #e2e8f0;">{asset} Spot</th>
              <th align="right" style="padding:6px 8px;font-size:10px;color:#475569;border-bottom:1px solid #e2e8f0;">Now</th>
              <th align="right" style="padding:6px 8px;font-size:10px;color:#475569;border-bottom:1px solid #e2e8f0;">Mid</th>
              <th align="right" style="padding:6px 8px;font-size:10px;color:#475569;border-bottom:1px solid #e2e8f0;">Expiry</th>
            </tr>
            {m_rows_html}
          </table>
        </div>
        """

    # Category-tailored AI block (skipped cleanly for test notifications)
    ai_html = ""
    if category != "test" and ai.get("sections"):
        conf_pct = ai.get("confidence_pct", 65)
        conf_label = ai.get("confidence_label", "Moderate")
        conf_bg = "#d1fae5" if conf_pct >= 70 else ("#fef3c7" if conf_pct >= 50 else "#fee2e2")
        conf_fg = "#047857" if conf_pct >= 70 else ("#b45309" if conf_pct >= 50 else "#b91c1c")
        ai_heading = {
            "exit": "AI Post-Trade Debrief",
            "protection_lock": "AI Floor & Cushion Brief",
            "incident": "AI Incident Diagnosis",
            "digest": "AI Portfolio & Market Digest",
        }.get(category, f"AI {asset} Market & Risk Brief")

        sec_blocks = []
        for idx, (s_title, s_body) in enumerate(ai["sections"]):
            sec_blocks.append(
                f'<div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;">'
                f'<strong>{html.escape(str(s_title))}:</strong> {html.escape(str(s_body))}</div>'
            )
            if idx == 1 and pnl_matrix_html:
                sec_blocks.append(pnl_matrix_html)

        next_steps_html = "".join(
            f'<li style="margin:4px 0;color:#1e293b;font-size:13px;line-height:1.5;">{html.escape(str(step))}</li>'
            for step in (ai.get("next_steps") or [])
        )
        ai_html = f"""
        <tr>
          <td class="pad-section" style="padding:10px 20px 18px 20px;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid {accent};border-radius:10px;">
              <tr>
                <td style="padding:14px 16px;">
                  <div style="margin-bottom:8px;">
                    <span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:{pill_fg};">
                      {html.escape(ai_heading)} · {html.escape(str(ai.get("source", "Risk Engine")))}
                    </span>
                    <span style="display:inline-block;margin-left:8px;padding:3px 9px;border-radius:999px;background:{conf_bg};color:{conf_fg};font-size:10px;font-weight:700;">
                      {conf_pct}% {html.escape(str(conf_label).upper())}
                    </span>
                  </div>
                  {"".join(sec_blocks)}
                  {f'<div style="font-size:12px;font-weight:700;color:#0f172a;margin-top:8px;">Recommended Actions:</div><ul style="margin:6px 0 0 18px;padding:0;">{next_steps_html}</ul>' if next_steps_html else ''}
                </td>
              </tr>
            </table>
          </td>
        </tr>
        """

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<style>
  @media only screen and (max-width: 620px) {{
    .outer-pad {{ padding: 8px !important; }}
    .pad-section {{ padding-left: 14px !important; padding-right: 14px !important; }}
    .kpi-card {{ width: 47% !important; min-width: 120px !important; }}
    .hdr-title {{ font-size: 16px !important; }}
  }}
  @media only screen and (max-width: 380px) {{
    .kpi-card {{ width: 98% !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:12px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-text-size-adjust:100%;" class="outer-pad">
<table width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:680px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 18px rgba(15,23,42,0.06);">
  <tr>
    <td class="pad-section" style="background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);padding:18px 20px;color:#ffffff;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <div class="hdr-title" style="font-size:17px;font-weight:700;letter-spacing:-0.01em;">&#9650; Delta Research Terminal</div>
            <div style="font-size:12px;color:#94a3b8;margin-top:3px;">{html.escape(account_name)} · {html.escape(mode.upper())}</div>
          </td>
          <td align="right" style="vertical-align:middle;">
            <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:{pill_bg};color:{pill_fg};font-size:10px;font-weight:700;letter-spacing:0.05em;white-space:nowrap;">
              {html.escape(event_type.upper())}
            </span>
          </td>
        </tr>
      </table>
    </td>
  </tr>
  <tr><td style="height:4px;background:{accent};"></td></tr>
  <tr>
    <td class="pad-section" style="padding:18px 20px 8px 20px;">
      <div style="font-size:19px;font-weight:700;color:#0f172a;line-height:1.3;">{html.escape(title)}</div>
      <div style="font-size:14px;color:#475569;margin-top:5px;line-height:1.5;">{html.escape(subtitle)}</div>
      <div style="font-size:12px;color:#64748b;margin-top:6px;">{html.escape(now_ist)}</div>
    </td>
  </tr>
  <tr>
    <td class="pad-section" style="padding:6px 14px;text-align:center;">
      {kpi_cards_html}
    </td>
  </tr>
  {charts_html}
  {positions_html}
  {f'<tr><td class="pad-section" style="padding:10px 20px;"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:8px;">{details_section_title}</div><table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;border-collapse:collapse;">{detail_rows_html}</table></td></tr>' if detail_rows_html else ""}
  {ai_html}
  <tr>
    <td class="pad-section" style="background:#f8fafc;padding:12px 20px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Sent automatically by Delta Research · Manage SMTP &amp; AI settings in Workspace Settings.
    </td>
  </tr>
</table>
</body>
</html>"""
    return subject, plain, html_body, inline_charts


def build_action_email(**kwargs) -> tuple[str, str, str]:
    """Backwards-compatible wrapper returning (subject, plain, html_body)."""
    subject, plain, html_body, _ = build_action_email_bundle(**kwargs)
    return subject, plain, html_body


def _send_email_sync(
    cfg: dict[str, Any],
    subject: str,
    plain: str,
    html_body: str,
    charts: list[tuple[str, bytes, str]] | None = None,
) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = cfg["from_addr"]
    msg["To"] = cfg["to_addr"]
    msg.set_content(plain)
    msg.add_alternative(html_body, subtype="html")
    if charts:
        html_part = msg.get_payload()[1]
        for cid, png_bytes, _alt in charts:
            html_part.add_related(
                png_bytes,
                maintype="image",
                subtype="png",
                cid=f"<{cid}>",
                filename=f"{cid}.png",
            )
    if cfg["port"] == 465:
        with smtplib.SMTP_SSL(cfg["host"], cfg["port"], timeout=12) as client:
            if cfg["user"] and cfg["password"]:
                client.login(cfg["user"], cfg["password"])
            client.send_message(msg)
    else:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=12) as client:
            if cfg["use_tls"]:
                client.starttls()
            if cfg["user"] and cfg["password"]:
                client.login(cfg["user"], cfg["password"])
            client.send_message(msg)


async def send_action_email(
    account,
    *,
    event_type: str,
    title: str,
    subtitle: str,
    mode: str = "LIVE",
    pnl_usd: float | None = None,
    fees_usd: float | None = None,
    peak_pnl_usd: float | None = None,
    floor_pnl_usd: float | None = None,
    spot_usd: float | None = None,
    details: dict[str, Any] | None = None,
    positions: list[dict[str, Any]] | None = None,
    raise_on_error: bool = False,
) -> bool:
    cfg = resolve_user_smtp(account)
    if cfg is None:
        return False
    category = _event_category(event_type)
    asset = _detect_asset(positions, title, subtitle, details)
    if spot_usd is None and category != "test":
        try:
            spot_usd = await (public_xaut_spot() if asset == "XAUT" else public_btc_spot())
        except (httpx.HTTPError, ValueError, TypeError):
            spot_usd = None

    ai_analysis = await _generate_email_ai_analysis(
        account,
        category=category,
        asset=asset,
        event_type=event_type,
        title=title,
        subtitle=subtitle,
        mode=mode,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        details=details,
        positions=positions,
    )
    subject, plain, html_body, charts = build_action_email_bundle(
        event_type=event_type,
        title=title,
        subtitle=subtitle,
        mode=mode,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        details=details,
        positions=positions,
        ai_analysis=ai_analysis,
        account_name=getattr(account, "name", None) or getattr(account, "email", "Trader"),
    )
    try:
        await asyncio.to_thread(_send_email_sync, cfg, subject, plain, html_body, charts)
        return True
    except Exception as exc:
        logger.warning("Action email failed (%s) for user_id=%s: %s", event_type, getattr(account, "id", None), exc)
        if raise_on_error:
            raise
        return False


_PENDING_EMAIL_TASKS: set[asyncio.Task[Any]] = set()


def fire_action_email(account, **kwargs) -> None:
    """Schedule non-blocking action email on the running event loop without delaying trade execution."""
    if resolve_user_smtp(account) is None:
        return
    try:
        loop = asyncio.get_running_loop()
        task = loop.create_task(send_action_email(account, **kwargs))
        _PENDING_EMAIL_TASKS.add(task)
        task.add_done_callback(_PENDING_EMAIL_TASKS.discard)
    except RuntimeError:
        pass


async def flush_pending_emails() -> None:
    """Await any pending fire-and-forget email tasks before an asyncio.run() loop exits."""
    if not _PENDING_EMAIL_TASKS:
        return
    pending = list(_PENDING_EMAIL_TASKS)
    await asyncio.gather(*pending, return_exceptions=True)


_NEMOTRON_ULTRA_MODEL = "nvidia/nemotron-3-ultra-550b-a55b"


async def send_account_digest_email(
    db,
    account,
    *,
    raise_on_error: bool = False,
) -> bool:
    """Send a deep, chart-enriched AI account digest covering active trades, today vs yesterday, and market outlook."""
    from app.services import portfolio_services

    cfg = resolve_user_smtp(account)
    if cfg is None:
        return False

    now_ist = datetime.now(UTC).astimezone(IST)
    today_ist = now_ist.date()
    yesterday_ist = today_ist - timedelta(days=1)

    overview: dict[str, Any] = {}
    try:
        overview = await portfolio_services.portfolio_overview(account, db=db)
    except (httpx.HTTPError, HTTPException, ValueError, TypeError, KeyError) as exc:
        logger.warning("Digest overview fetch failed for user_id=%s: %s", getattr(account, "id", None), exc)

    summary = overview.get("summary") or {}
    positions: list[dict[str, Any]] = list(overview.get("positions") or [])
    asset = _detect_asset(positions)
    spot_usd = overview.get("btc_spot_usd")
    if asset == "XAUT":
        try:
            spot_usd = await public_xaut_spot() or spot_usd
        except (httpx.HTTPError, ValueError, TypeError):
            pass
    if spot_usd is None:
        try:
            spot_usd = await public_btc_spot()
        except (httpx.HTTPError, ValueError, TypeError):
            spot_usd = None

    wallet_usd = float(summary.get("total_balance_usd") or 0.0)
    avail_usd = float(summary.get("available_balance_usd") or 0.0)
    open_upnl = float(summary.get("unrealized_pnl_usd") or 0.0)
    if not open_upnl and positions:
        open_upnl = round(sum(float(p.get("unrealized_pnl_usd") or 0.0) for p in positions), 2)

    ledger_by_date = {
        str(row.get("date")): row
        for row in (overview.get("daily_ledger") or [])
        if row.get("date")
    }

    async def _fetch_day(day_obj) -> dict[str, Any]:
        row = ledger_by_date.get(day_obj.isoformat())
        if row is not None:
            return row
        try:
            return await portfolio_services.portfolio_day_detail(account, day_obj, db=db)
        except (httpx.HTTPError, HTTPException, ValueError, TypeError, KeyError):
            return {}

    today_detail = await _fetch_day(today_ist)
    yesterday_detail = await _fetch_day(yesterday_ist)

    active_algos_info: list[dict[str, Any]] = []
    if db is not None:
        try:
            from sqlalchemy import select

            from app.models.algo_models import AlgoStrategy

            owner_key = portfolio_services.owner_key_for(account)
            algos = list(
                (
                    await db.scalars(
                        select(AlgoStrategy).where(
                            AlgoStrategy.owner_key == owner_key,
                            AlgoStrategy.is_active.is_(True),
                        )
                    )
                ).all()
            )
            for a in algos:
                active_algos_info.append(
                    {
                        "name": a.name,
                        "mode": a.execution_mode,
                        "entry_exit_ist": f"{a.entry_time_ist} → {a.exit_time_ist} IST" + (" (+1d)" if a.exit_next_day else ""),
                        "stop_loss": f"{a.combined_stop_loss_usd} ({a.combined_sl_unit})",
                        "take_profit": f"{a.combined_take_profit_usd} ({a.combined_tp_unit})",
                        "floor_pnl_usd": a.trailing_floor_pnl_usd,
                    }
                )
        except (ValueError, TypeError, KeyError, RuntimeError) as exc:
            logger.debug("Digest active algos fetch skipped: %s", exc)

    def _day_stats(detail: dict[str, Any]) -> dict[str, Any]:
        return {
            "net_pnl_usd": float(detail.get("net_pnl_usd") or detail.get("net_realized_pnl_usd") or 0.0),
            "gross_pnl_usd": float(detail.get("gross_pnl_usd") or detail.get("gross_realized_pnl_usd") or 0.0),
            "fees_usd": float(detail.get("fees_usd") or 0.0),
            "trades_count": int(detail.get("trade_count") or len(detail.get("trades") or [])),
            "wins": int(detail.get("wins") or 0),
            "losses": int(detail.get("losses") or 0),
        }

    t_stats = _day_stats(today_detail)
    y_stats = _day_stats(yesterday_detail)

    api_key, _ = resolve_user_nim_credentials(account) if account is not None else (None, "")
    if not api_key:
        api_key, _ = load_operator_nim()
    ai_analysis: dict[str, Any] | None = None
    if api_key:
        digest_ctx = {
            "timestamp_ist": now_ist.isoformat(),
            "asset": asset,
            "wallet_balance_usd": round(wallet_usd, 2),
            "available_balance_usd": round(avail_usd, 2),
            f"{asset.lower()}_spot_usd": spot_usd,
            "active_positions_count": len(positions),
            "active_unrealized_pnl_usd": round(open_upnl, 2),
            "current_day": t_stats,
            "past_day": y_stats,
            "active_algos": active_algos_info,
        }
        messages = [
            {
                "role": "system",
                "content": (
                    f"You are a senior institutional {asset} portfolio strategist for Delta Exchange India. "
                    "Summarize wallet performance comparing Today vs Yesterday, open risk vs protection floors, and key levels ahead. "
                    'Return ONLY valid JSON with keys: "confidence_pct" (0-100 account health score), "confidence_label" ("Healthy"/"Watch"/"Defensive"), '
                    '"performance_comparison" (3 concise sentences comparing Today vs Yesterday net P&L, fees, win rate, and wallet margin), '
                    '"market_outlook" (2-3 sentences covering spot levels, active positions, and volatility risk), '
                    '"next_steps" (array of 3-4 concrete, numbered-level actionable items).'
                ),
            },
            {"role": "user", "content": f"Generate a concise, data-specific scheduled account digest:\n{digest_ctx}"},
        ]
        try:
            used_model, _, raw_message, _ = await asyncio.wait_for(
                call_nim_with_fallback(
                    api_key=api_key,
                    primary_model=_NEMOTRON_ULTRA_MODEL,
                    messages=messages,
                    temperature=0.2,
                    max_tokens=1100,
                    require_json=True,
                ),
                timeout=35.0,
            )
            _, parsed_obj = parse_json_object(raw_message)
            parsed = parsed_obj or {}
            perf_c = str(parsed.get("performance_comparison") or "").strip()
            mkt_o = str(parsed.get("market_outlook") or "").strip()
            steps = [str(s).strip() for s in (parsed.get("next_steps") or []) if str(s).strip()]
            if perf_c and mkt_o and steps:
                ai_analysis = {
                    "category": "digest",
                    "source": f"NVIDIA NIM ({used_model})",
                    "confidence_pct": int(parsed.get("confidence_pct") or 72),
                    "confidence_label": str(parsed.get("confidence_label") or "Healthy"),
                    "sections": [
                        ("Today vs Yesterday Performance", perf_c),
                        (f"{asset} Market & Exposure Outlook", mkt_o),
                    ],
                    "next_steps": steps[:4],
                }
        except (httpx.HTTPError, HTTPException, TimeoutError, ValueError, TypeError, KeyError) as exc:
            logger.warning("Digest AI analysis fallback used (%s): %s", type(exc).__name__, exc)

    if ai_analysis is None:
        ai_analysis = {
            "category": "digest",
            "source": "Quantitative Account Engine",
            "confidence_pct": 74 if t_stats["net_pnl_usd"] >= 0 else 58,
            "confidence_label": "Healthy" if t_stats["net_pnl_usd"] >= 0 else "Watch",
            "sections": [
                (
                    "Today vs Yesterday Performance",
                    (f"Today ({today_ist}) Net P&L is {_fmt_money(t_stats['net_pnl_usd'], signed=True)} across {t_stats['trades_count']} trade(s) "
                    f"with ${t_stats['fees_usd']:.2f} fees, vs Yesterday ({yesterday_ist}) {_fmt_money(y_stats['net_pnl_usd'], signed=True)} "
                    f"across {y_stats['trades_count']} trade(s) (${y_stats['fees_usd']:.2f} fees). Wallet balance: ${wallet_usd:,.2f} (Available ${avail_usd:,.2f})."),
                ),
                (
                    f"{asset} Market & Exposure Outlook",
                    f"{len(positions)} active position(s) open at {_fmt_money(open_upnl, signed=True)} with {asset} spot at "
                    f"{'$' + f'{spot_usd:,.2f}' if spot_usd else 'current levels'}." if positions else f"No open exposure currently; {asset} spot is {'$' + f'{spot_usd:,.2f}' if spot_usd else 'updating'}.",
                ),
            ],
            "next_steps": [
                f"Compare today's fee drag (${t_stats['fees_usd']:.2f}) against gross P&L ({_fmt_money(t_stats['gross_pnl_usd'], signed=True)}).",
                "Verify Portfolio Balance Protection & Trailing SL parameters before the next IST session.",
            ],
        }

    digest_charts: list[tuple[str, bytes, str]] = []
    d_png = render_digest_chart(t_stats, y_stats, open_upnl)
    if d_png:
        digest_charts.append(("chart_digest", d_png, "Today vs Yesterday P&L Comparison"))

    details = {
        "_today_net": _fmt_money(t_stats["net_pnl_usd"], signed=True),
        "_yest_net": _fmt_money(y_stats["net_pnl_usd"], signed=True),
        "Wallet Balance": f"${wallet_usd:,.2f} (Available ${avail_usd:,.2f})",
        "Active Positions": f"{len(positions)} open ({_fmt_money(open_upnl, signed=True)} unrealized)",
        f"Current Day ({today_ist})": (
            f"Net {_fmt_money(t_stats['net_pnl_usd'], signed=True)} · Gross {_fmt_money(t_stats['gross_pnl_usd'], signed=True)} "
            f"· Fees ${t_stats['fees_usd']:.2f} · {t_stats['trades_count']} trades ({t_stats['wins']}W/{t_stats['losses']}L)"
        ),
        f"Past Day ({yesterday_ist})": (
            f"Net {_fmt_money(y_stats['net_pnl_usd'], signed=True)} · Gross {_fmt_money(y_stats['gross_pnl_usd'], signed=True)} "
            f"· Fees ${y_stats['fees_usd']:.2f} · {y_stats['trades_count']} trades ({y_stats['wins']}W/{y_stats['losses']}L)"
        ),
        "Active Algos": " | ".join(f"{a['name']} ({a['entry_exit_ist']})" for a in active_algos_info) or "None active",
    }

    subject, plain, html_body, charts = build_action_email_bundle(
        event_type="ACCOUNT DIGEST",
        title=f"Account & Performance Brief ({today_ist})",
        subtitle=(
            f"Wallet ${wallet_usd:,.2f} · Open P&L {_fmt_money(open_upnl, signed=True)} · "
            f"Today {_fmt_money(t_stats['net_pnl_usd'], signed=True)} vs Yesterday {_fmt_money(y_stats['net_pnl_usd'], signed=True)}"
        ),
        mode="LIVE" if getattr(account, "delta_key_encrypted", None) else "PAPER",
        pnl_usd=open_upnl if positions else t_stats["net_pnl_usd"],
        fees_usd=t_stats["fees_usd"],
        floor_pnl_usd=getattr(account, "balance_protection_locked_floor_usd", None),
        peak_pnl_usd=getattr(account, "balance_protection_peak_pnl_usd", None),
        spot_usd=spot_usd,
        details=details,
        positions=positions,
        ai_analysis=ai_analysis,
        account_name=getattr(account, "name", None) or getattr(account, "email", "Trader"),
        charts=digest_charts,
    )
    try:
        await asyncio.to_thread(_send_email_sync, cfg, subject, plain, html_body, charts)
        account.digest_last_sent_at = datetime.now(UTC)
        if db is not None:
            await db.flush()
        return True
    except Exception as exc:
        logger.warning("Account digest email failed for user_id=%s: %s", getattr(account, "id", None), exc)
        if raise_on_error:
            raise
        return False
