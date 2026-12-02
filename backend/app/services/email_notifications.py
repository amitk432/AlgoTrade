"""Rich full-width HTML trading & risk-action email notifications with AI analysis."""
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

from app.integrations.delta_exchange.client import public_btc_spot
from app.services.delta_credentials import decrypt_secret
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
) -> dict[str, Any]:
    """Compute P&L behavior across BTC spot shocks & time horizons, confidence %, and exact TP/SL bounds."""
    if not positions or not spot_usd or spot_usd <= 0:
        return {
            "rows": [],
            "confidence_pct": 62,
            "confidence_label": "Moderate",
            "spot_breakeven": None,
            "tp_sl_summary": "Hard SL -$50.00 · Breakeven Lock +$10.00 · Trailing SL +$15.00 / -$5.00 · Take Profit +$40.00.",
            "behavior_summary": "Short option P&L rises steadily as time to expiry shrinks (theta decay) while BTC stays near the ATM strike, but accelerates into losses if BTC breaks ±1.5%–2.0% beyond the breakeven band.",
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
        sym = str(p.get("symbol") or "")
        m = re.match(r"^([CP])-BTC-(\d+)-", sym.upper())
        if not m:
            continue
        opt_type = m.group(1)
        strike = float(m.group(2))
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

    # Quantitative confidence score (40% - 88%)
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
        total_btc_qty = sum(abs(leg[2]) * leg[4] for leg in parsed_legs) / max(1, len(parsed_legs))
        pts_cushion = (total_credit / total_btc_qty) if total_btc_qty > 0 else 0.0
        if pts_cushion > 0:
            spot_be = f"${avg_strike - pts_cushion:,.0f} – ${avg_strike + pts_cushion:,.0f}"

    if total_credit > 0:
        tp_rec = round(max(20.0, total_credit * 0.70), 2)
        hard_sl = round(max(25.0, total_credit * 0.90), 2)
        be_act = round(max(8.0, total_credit * 0.18), 2)
        trail_act = round(max(10.0, total_credit * 0.25), 2)
        trail_off = round(max(4.0, total_credit * 0.10), 2)
        tp_sl_summary = (
            f"Exact Take Profit: +${tp_rec:.2f} (70% credit) · Hard Stop Loss: -${hard_sl:.2f} · "
            f"Breakeven Lock: +${be_act:.2f} (+$1.00 floor) · Trailing SL: +${trail_act:.2f} / -${trail_off:.2f} trail"
            f"{f' · Spot Breakevens: {spot_be}' if spot_be else ''}."
        )
    else:
        tp_sl_summary = "Hard SL -$50.00 · Breakeven Lock +$10.00 · Trailing SL +$15.00 / -$5.00 · Take Profit +$40.00."

    exp_rem = next((str(p.get("expiry_remaining")) for p in positions if p.get("expiry_remaining")), "expiry")
    behavior_summary = (
        f"As time passes toward {exp_rem}, theta decay pushes P&L higher as long as BTC holds near strike"
        f"{f' ({spot_be})' if spot_be else ''}; a ±1% move keeps P&L near breakeven mid-session, while a ±2% breakout turns gamma negative."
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
    event_type: str,
    title: str,
    pnl_usd: float | None,
    fees_usd: float | None,
    floor_pnl_usd: float | None,
    spot_usd: float | None,
    positions: list[dict[str, Any]] | None,
    configured_model: str | None = None,
) -> dict[str, Any]:
    spot_txt = f"${spot_usd:,.2f}" if spot_usd else "unavailable"
    net_after_fees = (pnl_usd - fees_usd) if (pnl_usd is not None and fees_usd is not None) else pnl_usd
    btc_analysis = (
        f"BTC spot is trading around {spot_txt}. "
        "For short-straddle / sideways option positions, monitor ±0.8% to ±1.2% intraday spot expansion from ATM strike as the key gamma-risk threshold."
    )
    if floor_pnl_usd is not None and pnl_usd is not None:
        pos_assessment = (
            f"Event '{title}' locked a protective floor at {_fmt_money(floor_pnl_usd, signed=True)} "
            f"(Current P&L: {_fmt_money(pnl_usd, signed=True)}"
            f"{f', Est. Round-Trip Fees: {_fmt_money(fees_usd)}' if fees_usd is not None else ''}"
            f"{f', Net After Fees: {_fmt_money(net_after_fees, signed=True)}' if net_after_fees is not None else ''})."
        )
    elif pnl_usd is not None:
        pos_assessment = (
            f"{event_type} recorded at {_fmt_money(pnl_usd, signed=True)}"
            f"{f' across {len(positions)} active position(s)' if positions else ''}."
        )
    else:
        pos_assessment = f"{event_type} executed cleanly and logged to your Delta Research audit trail."

    ev_upper = event_type.upper()
    if "STOP LOSS" in ev_upper or "PROTECTION" in ev_upper:
        steps = [
            "Review BTC 15m/1h directional trend before re-entering a sideways straddle.",
            "Verify remaining wallet margin and confirm no orphan reduce-only orders remain on Delta Exchange.",
            "Keep Balance Protection active and wait for volatility contraction before starting the next cycle.",
        ]
    elif "BREAKEVEN" in ev_upper or "TRAILING" in ev_upper:
        steps = [
            f"Hold positions while P&L stays above the locked floor ({_fmt_money(floor_pnl_usd, signed=True)}); Delta Research monitors every 10s.",
            "Avoid manual early exit unless BTC breaks strongly beyond your short option strikes.",
            "Let Trailing SL ratchet upward automatically as theta decay accelerates.",
        ]
    elif "EXECUTED" in ev_upper:
        steps = [
            "Confirm both Call and Put legs are hedged and Portfolio Balance Protection is active.",
            "Monitor BTC spot distance from the ATM strike over the next 30–60 minutes.",
            "Let Breakeven Lock and Trailing SL manage downside automatically once profit targets are hit.",
        ]
    else:
        steps = [
            "Verify updated wallet balance and realized P&L in Portfolio Overview.",
            "Review trade execution fees and slippage in Trade History.",
            "Prepare parameters for the next scheduled IST trading window.",
        ]

    if positions:
        total_credit_est = sum(
            float(p.get("entry_price") or 0) * abs(float(p.get("size") or 0)) * float(p.get("contract_value") or 0.001)
            for p in positions
            if float(p.get("size") or 0) < 0
        )
        exp_str = next((str(p.get("expiry_remaining")) for p in positions if p.get("expiry_remaining")), "expiry")
        if total_credit_est > 0:
            exp_low = round(total_credit_est * 0.25, 2)
            exp_high = round(total_credit_est * 0.65, 2)
            trade_prediction = (
                f"Verdict: HOLD & TRAIL. Expected theta capture over {exp_str} is +${exp_low:.2f} to +${exp_high:.2f} "
                f"(~25%–65% of ${total_credit_est:.2f} short credit) if BTC stays within ±1.0% of entry spot ({spot_txt})."
            )
        else:
            trade_prediction = (
                f"Verdict: HOLD with active protection. Monitor BTC spot ({spot_txt}) vs strike levels over {exp_str}."
            )
    else:
        trade_prediction = (
            f"No open positions at this moment; monitor BTC spot ({spot_txt}) for the next sideways entry window."
        )

    quant = _compute_pnl_behavior_and_confidence(positions, spot_usd)
    model_label = configured_model or "nvidia/nemotron-3.5-bolt-e4b"

    return {
        "source": f"Quantitative Risk Engine (Fallback · {model_label})",
        "model": f"Quantitative Risk Engine (Configured Model: {model_label})",
        "confidence_pct": quant["confidence_pct"],
        "confidence_label": quant["confidence_label"],
        "btc_price_analysis": btc_analysis,
        "pnl_behavior_analysis": quant["behavior_summary"],
        "pnl_matrix": quant["rows"],
        "trade_prediction": trade_prediction,
        "recommended_risk_config": quant["tp_sl_summary"],
        "position_assessment": pos_assessment,
        "next_steps": steps,
    }


async def _generate_email_ai_analysis(
    account,
    *,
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
    api_key, model = resolve_user_nim_credentials(account) if account is not None else (None, "")
    quant = _compute_pnl_behavior_and_confidence(positions, spot_usd)
    if not api_key:
        return _fallback_ai_analysis(
            event_type=event_type,
            title=title,
            pnl_usd=pnl_usd,
            fees_usd=fees_usd,
            floor_pnl_usd=floor_pnl_usd,
            spot_usd=spot_usd,
            positions=positions,
            configured_model=model,
        )
    pos_summary = [
        {
            "symbol": p.get("symbol"),
            "side": p.get("side") or ("short" if float(p.get("size") or 0) < 0 else "long"),
            "size": p.get("size"),
            "entry_price": p.get("entry_price"),
            "mark_price": p.get("mark_price"),
            "unrealized_pnl_usd": p.get("unrealized_pnl_usd"),
            "entry_time_ist": p.get("entry_time_ist"),
            "entry_spot_usd": p.get("entry_spot_usd"),
            "expiry_date": p.get("expiry_date"),
            "expiry_remaining": p.get("expiry_remaining"),
            "margin_usd": p.get("margin_usd"),
            "contract_value": p.get("contract_value"),
            "greeks": p.get("greeks"),
        }
        for p in (positions or [])[:6]
    ]
    acct_risk = {}
    if account is not None:
        acct_risk = {
            "balance_protection_enabled": getattr(account, "balance_protection_enabled", None),
            "max_loss_usd": getattr(account, "balance_protection_max_loss_usd", None),
            "trailing_enabled": getattr(account, "balance_protection_trailing_enabled", None),
            "trail_activation_usd": getattr(account, "balance_protection_trail_activation_usd", None),
            "trail_offset_usd": getattr(account, "balance_protection_trail_offset_usd", None),
            "breakeven_enabled": getattr(account, "balance_protection_breakeven_enabled", None),
            "breakeven_activation_usd": getattr(account, "balance_protection_breakeven_activation_usd", None),
        }
    prompt_ctx = {
        "event_type": event_type,
        "title": title,
        "subtitle": subtitle,
        "mode": mode,
        "btc_spot_usd": spot_usd,
        "combined_pnl_usd": pnl_usd,
        "est_roundtrip_fees_usd": fees_usd,
        "peak_pnl_usd": peak_pnl_usd,
        "locked_floor_usd": floor_pnl_usd,
        "account_risk_settings": acct_risk,
        "quant_pnl_matrix": quant["rows"],
        "quant_confidence_pct": quant["confidence_pct"],
        "quant_spot_breakeven": quant["spot_breakeven"],
        "details": details or {},
        "positions": pos_summary,
    }
    messages = [
        {
            "role": "system",
            "content": (
                "You are an institutional BTC options & portfolio risk analyst for Delta Exchange India. "
                "Analyze the active/executed trade, BTC spot, strike prices, expiry remaining, Greeks, fees, and quant_pnl_matrix. "
                "Return ONLY valid JSON with keys: "
                '"confidence_pct" (integer 0-100 representing trade win/hold confidence), '
                '"confidence_label" (short string e.g. "High", "Moderate-High", "Moderate", "Cautious"), '
                '"btc_price_analysis" (2 concise sentences on current BTC spot price, strike distance & volatility/gamma risk), '
                '"pnl_behavior_analysis" (2 sentences explaining how P&L behaves over remaining time/theta decay and across BTC spot moves), '
                '"trade_prediction" (2-3 sentences stating expected P&L range in USD and an explicit verdict: HOLD, CLOSE, or TRAIL), '
                '"recommended_risk_config" (1-2 concise sentences giving exact predicted Take Profit $, Hard Stop Loss $, Breakeven Lock $, Trailing SL activate/offset $, and BTC spot breakevens), '
                '"position_assessment" (2 concise sentences interpreting current P&L, fees, locked floor, and margin), '
                '"next_steps" (array of 3-4 short actionable bullet strings).'
            ),
        },
        {"role": "user", "content": f"Analyze this live trading alert/position and provide confidence %, P&L behavior vs time & BTC spot, exact TP/SL predictions, and hold/close/trail verdict:\n{prompt_ctx}"},
    ]
    try:
        used_model, _, raw_message, _ = await asyncio.wait_for(
            call_nim_with_fallback(
                api_key=api_key,
                primary_model=model,
                messages=messages,
                temperature=0.2,
                max_tokens=850,
                require_json=True,
            ),
            timeout=20.0,
        )
        _, parsed_obj = parse_json_object(raw_message)
        parsed = parsed_obj or {}
        btc_a = str(parsed.get("btc_price_analysis") or "").strip()
        beh_a = str(parsed.get("pnl_behavior_analysis") or "").strip() or quant["behavior_summary"]
        pred_a = str(parsed.get("trade_prediction") or "").strip()
        risk_a = str(parsed.get("recommended_risk_config") or "").strip() or quant["tp_sl_summary"]
        pos_a = str(parsed.get("position_assessment") or "").strip()
        steps = [str(s).strip() for s in (parsed.get("next_steps") or []) if str(s).strip()]
        try:
            conf_pct = max(5, min(99, int(parsed.get("confidence_pct") or quant["confidence_pct"])))
        except (TypeError, ValueError):
            conf_pct = quant["confidence_pct"]
        conf_lbl = str(parsed.get("confidence_label") or quant["confidence_label"]).strip()
        if btc_a and pos_a and steps:
            return {
                "source": f"NVIDIA NIM ({used_model})",
                "model": f"NVIDIA NIM · {used_model}",
                "confidence_pct": conf_pct,
                "confidence_label": conf_lbl,
                "btc_price_analysis": btc_a,
                "pnl_behavior_analysis": beh_a,
                "pnl_matrix": quant["rows"],
                "trade_prediction": pred_a,
                "recommended_risk_config": risk_a,
                "position_assessment": pos_a,
                "next_steps": steps[:4],
            }
    except (httpx.HTTPError, HTTPException, TimeoutError, ValueError, TypeError, KeyError) as exc:
        logger.debug("Email AI analysis fallback used: %s", exc)
    return _fallback_ai_analysis(
        event_type=event_type,
        title=title,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        positions=positions,
        configured_model=model,
    )


def build_action_email(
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
) -> tuple[str, str, str]:
    """Build (subject, plain_text, full_width_rich_html) for a trading/risk event."""
    now_ist = datetime.now(UTC).astimezone(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    accent, pill_bg, pill_fg = _EVENT_THEMES.get(event_type.upper(), ("#2563eb", "#dbeafe", "#1d4ed8"))
    pnl_color = "#10b981" if (pnl_usd or 0) > 0 else ("#ef4444" if (pnl_usd or 0) < 0 else "#64748b")
    net_after_fees = round(pnl_usd - fees_usd, 2) if (pnl_usd is not None and fees_usd is not None) else None
    subject = f"[Delta Research · {mode.upper()}] {event_type}: {title}"

    rows = details or {}
    ai = ai_analysis or _fallback_ai_analysis(
        event_type=event_type,
        title=title,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=spot_usd,
        positions=positions,
    )

    text_lines = [
        f"Delta Research — {event_type} ({mode.upper()})",
        f"Time: {now_ist}",
        f"Account: {account_name}",
        f"Event: {title}",
        subtitle,
        "",
    ]
    if pnl_usd is not None:
        text_lines.append(f"Combined P&L: {_fmt_money(pnl_usd, signed=True)}")
    if fees_usd is not None:
        text_lines.append(f"Est. Round-Trip Fees: {_fmt_money(fees_usd)}")
    if net_after_fees is not None:
        text_lines.append(f"Net P&L After Fees: {_fmt_money(net_after_fees, signed=True)}")
    if peak_pnl_usd is not None:
        text_lines.append(f"Peak P&L: {_fmt_money(peak_pnl_usd, signed=True)}")
    if floor_pnl_usd is not None:
        text_lines.append(f"Locked Floor: {_fmt_money(floor_pnl_usd, signed=True)}")
    if spot_usd is not None:
        text_lines.append(f"BTC Spot: ${spot_usd:,.2f}")
    for k, v in rows.items():
        text_lines.append(f"{k}: {v}")
    text_lines.extend([
        "",
        f"AI & Market Analysis ({ai.get('source', 'Risk Engine')}):",
        f"- Analysis Model: {ai.get('model') or ai.get('source', 'Risk Engine')}",
        f"- Trade Confidence: {ai.get('confidence_pct', 62)}% ({ai.get('confidence_label', 'Moderate')})",
        f"- BTC Price Analysis: {ai.get('btc_price_analysis', '')}",
        *([f"- P&L vs Time & BTC Spot: {ai.get('pnl_behavior_analysis', '')}"] if ai.get("pnl_behavior_analysis") else []),
        *([f"- AI Prediction & Verdict: {ai.get('trade_prediction', '')}"] if ai.get("trade_prediction") else []),
        *([f"- Exact TP / SL & Trail Prediction: {ai.get('recommended_risk_config', '')}"] if ai.get("recommended_risk_config") else []),
        f"- Position Assessment: {ai.get('position_assessment', '')}",
        "- Next Steps:",
        *[f"  * {step}" for step in (ai.get("next_steps") or [])],
    ])
    plain = "\n".join(text_lines)

    bar_html = ""
    if pnl_usd is not None:
        pct = max(4, min(96, int(50 + max(-50.0, min(50.0, pnl_usd)))))
        bar_html = f"""
        <tr><td style="padding:14px 24px 6px 24px;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:6px;">
            P&amp;L &amp; Risk Position Gauge
          </div>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#e2e8f0;border-radius:999px;height:10px;overflow:hidden;">
            <tr>
              <td width="{pct}%" style="background:{pnl_color};height:10px;border-radius:999px;"></td>
              <td width="{100 - pct}%" style="height:10px;"></td>
            </tr>
          </table>
        </td></tr>
        """

    detail_rows_html = "".join(
        f"""
        <tr>
          <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:13px;width:30%;">{html.escape(str(k))}</td>
          <td style="padding:10px 14px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:13px;font-weight:600;">{html.escape(str(v))}</td>
        </tr>
        """
        for k, v in rows.items()
    )

    positions_html = ""
    if positions:
        pos_rows = []
        for p in positions:
            sym = html.escape(str(p.get("symbol") or "—"))
            sz = float(p.get("size") or 0)
            side = "LONG" if sz > 0 else ("SHORT" if sz < 0 else "FLAT")
            side_col = "#047857" if sz > 0 else "#b91c1c"
            entry_px = p.get("entry_price")
            mark_px = p.get("mark_price")
            entry_ist = html.escape(str(p.get("entry_time_ist") or "—"))
            entry_spot = p.get("entry_spot_usd")
            exp_rem = html.escape(str(p.get("expiry_remaining") or "—"))
            upnl = p.get("unrealized_pnl_usd")
            upnl_val = float(upnl) if upnl is not None else 0.0
            upnl_col = "#10b981" if upnl_val > 0 else ("#ef4444" if upnl_val < 0 else "#64748b")
            pos_rows.append(
                f"""
                <tr>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:600;color:#0f172a;">{sym}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;color:{side_col};">{side}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;">{abs(sz):g}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#475569;">{"$" + f"{float(entry_px):,.2f}" if entry_px else "—"}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#475569;">{"$" + f"{float(mark_px):,.2f}" if mark_px else "—"}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">{entry_ist}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">{"$" + f"{float(entry_spot):,.2f}" if entry_spot else "—"}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#475569;">{exp_rem}</td>
                  <td style="padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:13px;font-weight:700;color:{upnl_col};text-align:right;">{_fmt_money(upnl_val, signed=True)}</td>
                </tr>
                """
            )
        positions_html = f"""
        <tr>
          <td style="padding:10px 24px 6px 24px;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:8px;">
              Active / Affected Positions ({len(positions)})
            </div>
            <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;border-collapse:collapse;">
              <tr style="background:#f8fafc;">
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Contract</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Side</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Lots</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Entry</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Mark</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Executed (IST)</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Entry BTC</th>
                <th align="left" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Expiry Left</th>
                <th align="right" style="padding:8px 12px;font-size:11px;color:#64748b;text-transform:uppercase;border-bottom:1px solid #e2e8f0;">Unrealized P&amp;L</th>
              </tr>
              {"".join(pos_rows)}
            </table>
          </td>
        </tr>
        """

    pnl_matrix_html = ""
    matrix_rows = ai.get("pnl_matrix") or []
    if matrix_rows:
        m_rows_html = "".join(
            f"""
            <tr>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;color:#0f172a;">{html.escape(str(mr["label"]))} (${mr["spot_usd"]:,.0f})</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;color:{'#10b981' if mr['now_pnl'] >= 0 else '#ef4444'};">{_fmt_money(mr["now_pnl"], signed=True)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;color:{'#10b981' if mr['mid_pnl'] >= 0 else '#ef4444'};">{_fmt_money(mr["mid_pnl"], signed=True)}</td>
              <td style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;color:{'#10b981' if mr['expiry_pnl'] >= 0 else '#ef4444'};">{_fmt_money(mr["expiry_pnl"], signed=True)}</td>
            </tr>
            """
            for mr in matrix_rows
        )
        pnl_matrix_html = f"""
        <div style="margin:10px 0 10px 0;">
          <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#475569;margin-bottom:6px;">
            Estimated P&amp;L vs. BTC Spot &amp; Time Decay
          </div>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;border-collapse:collapse;">
            <tr style="background:#f1f5f9;">
              <th align="left" style="padding:6px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">BTC Move (Spot)</th>
              <th align="right" style="padding:6px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">Now</th>
              <th align="right" style="padding:6px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">Mid-Session</th>
              <th align="right" style="padding:6px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">At Expiry</th>
            </tr>
            {m_rows_html}
          </table>
        </div>
        """

    conf_pct = ai.get("confidence_pct", 62)
    conf_label = ai.get("confidence_label", "Moderate")
    conf_bg = "#d1fae5" if conf_pct >= 70 else ("#fef3c7" if conf_pct >= 50 else "#fee2e2")
    conf_fg = "#047857" if conf_pct >= 70 else ("#b45309" if conf_pct >= 50 else "#b91c1c")
    model_used = str(ai.get("model") or ai.get("source") or "Quantitative Risk Engine")

    next_steps_html = "".join(
        f'<li style="margin:4px 0;color:#1e293b;font-size:13px;line-height:1.5;">{html.escape(str(step))}</li>'
        for step in (ai.get("next_steps") or [])
    )
    ai_html = f"""
    <tr>
      <td style="padding:12px 24px 18px 24px;">
        <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #2563eb;border-radius:10px;">
          <tr>
            <td style="padding:14px 18px;">
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">
                <tr>
                  <td style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#1d4ed8;">
                    AI Market &amp; Risk Analysis · {html.escape(str(ai.get("source", "Risk Engine")))}
                  </td>
                  <td align="right">
                    <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:{conf_bg};color:{conf_fg};font-size:11px;font-weight:700;">
                      {conf_pct}% CONFIDENCE ({html.escape(str(conf_label).upper())})
                    </span>
                  </td>
                </tr>
              </table>
              <div style="font-size:12px;color:#475569;margin-bottom:8px;">
                <strong>Analysis Model:</strong> <code style="background:#e2e8f0;padding:1px 6px;border-radius:4px;color:#0f172a;">{html.escape(model_used)}</code>
              </div>
              <div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;">
                <strong>Current BTC Price Analysis:</strong> {html.escape(str(ai.get("btc_price_analysis", "")))}
              </div>
              {f'<div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;"><strong>P&amp;L vs. Time &amp; BTC Spot:</strong> {html.escape(str(ai.get("pnl_behavior_analysis", "")))}</div>' if ai.get("pnl_behavior_analysis") else ""}
              {pnl_matrix_html}
              {f'<div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;"><strong>Active Trade Trajectory &amp; AI Prediction:</strong> {html.escape(str(ai.get("trade_prediction", "")))}</div>' if ai.get("trade_prediction") else ""}
              {f'<div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;"><strong>Exact TP / SL &amp; Trail Prediction:</strong> {html.escape(str(ai.get("recommended_risk_config", "")))}</div>' if ai.get("recommended_risk_config") else ""}
              <div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;">
                <strong>Position &amp; Risk Assessment:</strong> {html.escape(str(ai.get("position_assessment", "")))}
              </div>
              <div style="font-size:13px;font-weight:700;color:#0f172a;margin-top:6px;">Recommended Next Steps:</div>
              <ul style="margin:6px 0 0 18px;padding:0;">
                {next_steps_html}
              </ul>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    """

    kpi_cards = f"""
    <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:10px 0;">
      <tr>
        <td width="16.6%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Combined P&amp;L</div>
          <div style="font-size:18px;font-weight:700;color:{pnl_color};margin-top:4px;">{_fmt_money(pnl_usd, signed=True)}</div>
        </td>
        <td width="16.6%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Locked Floor</div>
          <div style="font-size:18px;font-weight:700;color:#0f172a;margin-top:4px;">{_fmt_money(floor_pnl_usd, signed=True)}</div>
        </td>
        <td width="16.6%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Peak P&amp;L</div>
          <div style="font-size:18px;font-weight:700;color:#10b981;margin-top:4px;">{_fmt_money(peak_pnl_usd, signed=True)}</div>
        </td>
        <td width="16.6%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Est. Fees</div>
          <div style="font-size:18px;font-weight:700;color:#475569;margin-top:4px;">{_fmt_money(fees_usd)}</div>
        </td>
        <td width="16.6%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">Net After Fees</div>
          <div style="font-size:18px;font-weight:700;color:{pnl_color};margin-top:4px;">{_fmt_money(net_after_fees, signed=True)}</div>
        </td>
        <td width="16.6%" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;">
          <div style="font-size:11px;color:#64748b;text-transform:uppercase;">BTC Spot</div>
          <div style="font-size:18px;font-weight:700;color:#0f172a;margin-top:4px;">{"$" + f"{spot_usd:,.2f}" if spot_usd else "—"}</div>
        </td>
      </tr>
    </table>
    """

    html_body = f"""<!DOCTYPE html>
<html><body style="margin:0;padding:12px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
<table width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:100%;margin:0;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 18px rgba(15,23,42,0.06);">
  <tr>
    <td style="background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);padding:20px 24px;color:#ffffff;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">&#9650; Delta Research Terminal</div>
            <div style="font-size:12px;color:#94a3b8;margin-top:3px;">Automated Execution, Portfolio Risk &amp; AI Market Brief · {html.escape(account_name)}</div>
          </td>
          <td align="right">
            <span style="display:inline-block;padding:6px 13px;border-radius:999px;background:{pill_bg};color:{pill_fg};font-size:11px;font-weight:700;letter-spacing:0.05em;">
              {html.escape(event_type.upper())}
            </span>
          </td>
        </tr>
      </table>
    </td>
  </tr>
  <tr><td style="height:4px;background:{accent};"></td></tr>
  <tr>
    <td style="padding:20px 24px 10px 24px;">
      <div style="font-size:20px;font-weight:700;color:#0f172a;">{html.escape(title)}</div>
      <div style="font-size:14px;color:#475569;margin-top:4px;line-height:1.5;">{html.escape(subtitle)}</div>
      <div style="font-size:12px;color:#64748b;margin-top:6px;">{html.escape(now_ist)} · Mode: <strong>{html.escape(mode.upper())}</strong></div>
    </td>
  </tr>
  <tr><td style="padding:8px 14px;">{kpi_cards}</td></tr>
  {bar_html}
  {positions_html}
  {f'<tr><td style="padding:14px 24px 8px 24px;"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:8px;">Execution &amp; Risk Parameters</div><table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;border-collapse:collapse;">{detail_rows_html}</table></td></tr>' if detail_rows_html else ""}
  {ai_html}
  <tr>
    <td style="background:#f8fafc;padding:12px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Sent automatically by Delta Research · Manage SMTP &amp; AI API Configs in Profile Settings.
    </td>
  </tr>
</table>
</body></html>"""
    return subject, plain, html_body


def _send_email_sync(cfg: dict[str, Any], subject: str, plain: str, html_body: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = cfg["from_addr"]
    msg["To"] = cfg["to_addr"]
    msg.set_content(plain)
    msg.add_alternative(html_body, subtype="html")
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
    if spot_usd is None:
        try:
            spot_usd = await public_btc_spot()
        except (httpx.HTTPError, ValueError, TypeError):
            spot_usd = None
    ai_analysis = await _generate_email_ai_analysis(
        account,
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
    subject, plain, html_body = build_action_email(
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
        await asyncio.to_thread(_send_email_sync, cfg, subject, plain, html_body)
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
    """Send a deep AI account digest covering active trades, today vs yesterday, and BTC outlook."""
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
    spot_usd = overview.get("btc_spot_usd")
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

    # Fetch active algo strategies for SL / TP / Breakeven / Trailing / Exit context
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
                        "breakeven": (
                            f"Active (activate +${a.move_sl_to_breakeven_usd:.2f}, buffer +${a.breakeven_buffer_usd:.2f})"
                            if getattr(a, "breakeven_enabled", False)
                            else "Disabled"
                        ),
                        "trailing_sl": (
                            f"Active (activate +${a.trailing_sl_activate_usd:.2f}, offset ${a.trailing_sl_offset_usd:.2f})"
                            if a.trailing_sl_enabled
                            else "Disabled"
                        ),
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
        pos_compact = [
            {
                "symbol": p.get("symbol"),
                "size": p.get("size"),
                "entry": p.get("entry_price"),
                "mark": p.get("mark_price"),
                "upnl": p.get("unrealized_pnl_usd"),
            }
            for p in positions[:8]
        ]
        digest_ctx = {
            "timestamp_ist": now_ist.isoformat(),
            "wallet_balance_usd": round(wallet_usd, 2),
            "available_balance_usd": round(avail_usd, 2),
            "btc_spot_usd": spot_usd,
            "active_positions_count": len(positions),
            "active_unrealized_pnl_usd": round(open_upnl, 2),
            "active_positions": pos_compact,
            "current_day_ist": str(today_ist),
            "current_day": t_stats,
            "past_day_ist": str(yesterday_ist),
            "past_day": y_stats,
            "portfolio_protection": {
                "hard_sl_enabled": bool(getattr(account, "balance_protection_enabled", False)),
                "max_loss_usd": getattr(account, "balance_protection_max_loss_usd", "50"),
                "breakeven_enabled": bool(getattr(account, "balance_protection_breakeven_enabled", False)),
                "breakeven_activate_usd": getattr(account, "balance_protection_breakeven_activation_usd", "10"),
                "breakeven_buffer_usd": getattr(account, "balance_protection_breakeven_profit_usd", "1"),
                "trailing_enabled": bool(getattr(account, "balance_protection_trailing_enabled", False)),
                "trail_activate_usd": getattr(account, "balance_protection_trail_activation_usd", "20"),
                "trail_offset_usd": getattr(account, "balance_protection_trail_offset_usd", "10"),
                "locked_floor_usd": getattr(account, "balance_protection_locked_floor_usd", None),
                "peak_pnl_usd": getattr(account, "balance_protection_peak_pnl_usd", None),
            },
            "active_algos_rules": active_algos_info,
        }
        messages = [
            {
                "role": "system",
                "content": (
                    "You are a senior institutional BTC options & portfolio strategist for Delta Exchange India. "
                    "Analyze the account's active trades, implemented SL/BE/Trailing/TP rules, current day vs past day performance, and BTC spot price in thorough detail. "
                    "Return ONLY valid JSON with keys: "
                    '"btc_price_analysis" (3-4 detailed sentences covering current BTC spot, intraday momentum, volatility/gamma exposure near active strikes, and key support/resistance levels), '
                    '"trade_prediction" (3-4 detailed sentences predicting how the active trades can proceed — theta decay pace vs directional breakout scenarios, exact strike/breakeven danger zones, and likelihood of hitting Trailing SL, BE, or TP), '
                    '"position_assessment" (3-4 detailed sentences covering wallet balance, margin utilization, open P&L vs active protection floors, and today vs yesterday net P&L, fee drag, and win-rate comparison), '
                    '"next_steps" (array of 4-5 specific, detailed, actionable bullet strings referencing exact dollar levels and strikes).'
                ),
            },
            {"role": "user", "content": f"Generate a comprehensive, deep scheduled account digest analysis:\n{digest_ctx}"},
        ]
        try:
            used_model, _, raw_message, _ = await asyncio.wait_for(
                call_nim_with_fallback(
                    api_key=api_key,
                    primary_model=_NEMOTRON_ULTRA_MODEL,
                    messages=messages,
                    temperature=0.2,
                    max_tokens=1500,
                    require_json=True,
                ),
                timeout=35.0,
            )
            _, parsed_obj = parse_json_object(raw_message)
            parsed = parsed_obj or {}
            btc_a = str(parsed.get("btc_price_analysis") or "").strip()
            pred_a = str(parsed.get("trade_prediction") or "").strip()
            pos_a = str(parsed.get("position_assessment") or "").strip()
            raw_steps = parsed.get("next_steps")
            if isinstance(raw_steps, str):
                steps = [s.strip("-• \t") for s in raw_steps.splitlines() if s.strip()]
            else:
                steps = [str(s).strip() for s in (raw_steps or []) if str(s).strip()]
            if btc_a and pos_a and steps:
                ai_analysis = {
                    "source": f"NVIDIA NIM ({used_model})",
                    "btc_price_analysis": btc_a,
                    "trade_prediction": pred_a,
                    "position_assessment": pos_a,
                    "next_steps": steps[:5],
                }
            else:
                logger.warning("Digest NIM parsed JSON missing keys from %s: %s", used_model, list(parsed.keys()))
        except (httpx.HTTPError, HTTPException, TimeoutError, ValueError, TypeError, KeyError) as exc:
            logger.warning("Digest AI analysis fallback used (%s): %s", type(exc).__name__, exc)

    if ai_analysis is None:
        pred_fallback = (
            f"With {len(positions)} open position(s) at {_fmt_money(open_upnl, signed=True)} and BTC spot around "
            f"{'$' + f'{spot_usd:,.2f}' if spot_usd else 'current levels'}, continued range-bound consolidation allows theta decay "
            "to expand profits toward TP/Trailing SL, whereas a sharp >1% directional move will test your Breakeven/Hard SL floor."
            if positions
            else "No active positions are currently open; waiting for the next scheduled entry window."
        )
        ai_analysis = {
            "source": "Quantitative Account Engine",
            "btc_price_analysis": (
                f"BTC spot is at ${spot_usd:,.2f}. " if spot_usd else "BTC spot is updating. "
            )
            + "Monitor ±1% intraday moves around active option strikes for gamma expansion.",
            "trade_prediction": pred_fallback,
            "position_assessment": (
                f"Wallet Balance is ${wallet_usd:,.2f} (Available ${avail_usd:,.2f}) with {len(positions)} active position(s) "
                f"at {_fmt_money(open_upnl, signed=True)} unrealized P&L. "
                f"Today ({today_ist}) Net P&L is {_fmt_money(t_stats['net_pnl_usd'], signed=True)} ({t_stats['trades_count']} trades, fees ${t_stats['fees_usd']:.2f}) "
                f"vs Yesterday ({yesterday_ist}) {_fmt_money(y_stats['net_pnl_usd'], signed=True)} ({y_stats['trades_count']} trades, fees ${y_stats['fees_usd']:.2f})."
            ),
            "next_steps": [
                "Review active positions against your Portfolio Balance Protection & Trailing SL settings.",
                f"Compare today's fee drag (${t_stats['fees_usd']:.2f}) vs yesterday (${y_stats['fees_usd']:.2f}) to optimize order timing.",
                "Ensure Delta Exchange API IP whitelist and margin buffer remain healthy before the next scheduled algo window.",
            ],
        }

    prot_sl = (
        f"Active · Auto-close at -${getattr(account, 'balance_protection_max_loss_usd', '50')}"
        if getattr(account, "balance_protection_enabled", False)
        else "Disabled"
    )
    prot_be = (
        f"Active · Activate at +${getattr(account, 'balance_protection_breakeven_activation_usd', '10')} · "
        f"Locked Profit Buffer +${getattr(account, 'balance_protection_breakeven_profit_usd', '1')}"
        if getattr(account, "balance_protection_breakeven_enabled", False)
        else "Disabled"
    )
    prot_trail = (
        f"Active · Activate at +${getattr(account, 'balance_protection_trail_activation_usd', '20')} · "
        f"Offset ${getattr(account, 'balance_protection_trail_offset_usd', '10')}"
        + (
            f" · Current Floor +${account.balance_protection_locked_floor_usd:.2f}"
            if getattr(account, "balance_protection_locked_floor_usd", None) is not None
            else ""
        )
        if getattr(account, "balance_protection_trailing_enabled", False)
        else "Disabled"
    )
    if active_algos_info:
        tp_summary = " | ".join(f"{a['name']}: TP {a['take_profit']} · SL {a['stop_loss']} ({a['entry_exit_ist']})" for a in active_algos_info)
    else:
        def_tp = getattr(account, "default_take_profit_usd", None)
        tp_summary = f"Default Target: {def_tp}% / USD (no active algo cycle; Portfolio TP not capped)" if def_tp else "Managed manually / via Algo"

    details = {
        "Wallet Balance": f"${wallet_usd:,.2f} (Available ${avail_usd:,.2f})",
        "Active Positions": f"{len(positions)} open ({_fmt_money(open_upnl, signed=True)} unrealized)",
        "Hard Stop Loss (Portfolio)": prot_sl,
        "Breakeven Stop Loss": prot_be,
        "Trailing Stop Loss": prot_trail,
        "Take Profit (TP) & Algo Rules": tp_summary,
        f"Current Day ({today_ist})": (
            f"Net {_fmt_money(t_stats['net_pnl_usd'], signed=True)} · Gross {_fmt_money(t_stats['gross_pnl_usd'], signed=True)} "
            f"· Fees ${t_stats['fees_usd']:.2f} · {t_stats['trades_count']} trades ({t_stats['wins']}W/{t_stats['losses']}L)"
        ),
        f"Past Day ({yesterday_ist})": (
            f"Net {_fmt_money(y_stats['net_pnl_usd'], signed=True)} · Gross {_fmt_money(y_stats['gross_pnl_usd'], signed=True)} "
            f"· Fees ${y_stats['fees_usd']:.2f} · {y_stats['trades_count']} trades ({y_stats['wins']}W/{y_stats['losses']}L)"
        ),
    }

    subject, plain, html_body = build_action_email(
        event_type="ACCOUNT DIGEST",
        title=f"Scheduled Account & AI Performance Brief ({today_ist})",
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
    )
    try:
        await asyncio.to_thread(_send_email_sync, cfg, subject, plain, html_body)
        account.digest_last_sent_at = datetime.now(UTC)
        if db is not None:
            await db.flush()
        return True
    except Exception as exc:
        logger.warning("Account digest email failed for user_id=%s: %s", getattr(account, "id", None), exc)
        if raise_on_error:
            raise
        return False
