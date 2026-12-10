"""Responsive full-width HTML trading & risk-action email notifications with crisp infographics, 2x payoff charts, and tailored AI."""
from __future__ import annotations

import asyncio
import html
import logging
import smtplib
from datetime import UTC, datetime, timedelta, timezone
from email.message import EmailMessage
from typing import Any

import httpx
from cryptography.fernet import InvalidToken
from fastapi import HTTPException

from app.integrations.delta_exchange.client import public_btc_spot, public_xaut_spot
from app.services.delta_credentials import decrypt_secret
from app.services.email_charts import payoff_chart_metadata, render_payoff_chart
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
    "ACTIVE POSITION BRIEF": ("#0284c7", "#e0f2fe", "#0369a1"),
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


def _symbol_asset(symbol: str | None) -> str | None:
    s = (symbol or "").strip().upper()
    if not s:
        return None
    if "XAUT" in s:
        return "XAUT"
    if "XAUUSD" in s:
        return "XAUUSD"
    if "BTC" in s:
        return "BTC"
    return None


def _is_option_symbol(symbol: str | None, contract_type: str | None = None) -> bool:
    ct = (contract_type or "").lower()
    if "option" in ct:
        return True
    s = (symbol or "").strip().upper()
    return s.startswith(("C-", "P-"))


def _spot_valid_for_asset(asset: str, val: float | None) -> bool:
    if val is None or val <= 0:
        return False
    return not (asset in {"XAUT", "XAUUSD"} and val >= 15000.0)


def _detect_asset(
    positions: list[dict[str, Any]] | None,
    title: str = "",
    subtitle: str = "",
    details: dict[str, Any] | None = None,
) -> str:
    pos_assets: set[str] = set()
    for p in positions or []:
        sym_asset = _symbol_asset(str(p.get("symbol") or p.get("product_symbol") or ""))
        if sym_asset:
            pos_assets.add(sym_asset)
    if len(pos_assets) == 1:
        return next(iter(pos_assets))
    if len(pos_assets) > 1:
        return "BTC & XAUT" if pos_assets <= {"BTC", "XAUT", "XAUUSD"} else "PORTFOLIO"

    detail_blobs = []
    for k, v in (details or {}).items():
        if str(k).startswith("_"):
            continue
        detail_blobs.append(f"{k} {v}")
    detail_joined = " ".join(detail_blobs).upper()
    if "XAUT" in detail_joined:
        return "XAUT"
    if "XAUUSD" in detail_joined:
        return "XAUUSD"
    if "BTC" in detail_joined:
        return "BTC"

    joined = f"{title} {subtitle}".upper()
    if "XAUT" in joined or "GOLD" in joined:
        return "XAUT"
    if "XAUUSD" in joined:
        return "XAUUSD"
    return "BTC"


def _short_model_name(raw_model: str | None) -> str:
    s = (raw_model or "").strip()
    if not s:
        return "Quantitative Risk Engine"
    if "/" in s:
        s = s.split("/")[-1]
    return s.rstrip(")")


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


def _resolve_spot_for_asset(
    asset: str,
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
) -> float | None:
    """Return a spot price consistent with `asset`, rejecting leaked cross-asset spots."""
    if spot_usd is not None and _spot_valid_for_asset(asset, spot_usd):
        return round(float(spot_usd), 2)
    for p in positions or []:
        sym_asset = _symbol_asset(str(p.get("symbol") or p.get("product_symbol") or "")) or asset
        if asset not in {"BTC & XAUT", "PORTFOLIO"} and sym_asset != asset:
            continue
        sp = p.get("spot_price")
        if sp is not None:
            sp_f = float(sp)
            if _spot_valid_for_asset(sym_asset, sp_f):
                return round(sp_f, 2)
    return round(float(spot_usd), 2) if (spot_usd is not None and _spot_valid_for_asset(asset, spot_usd)) else None


def _classify_exposure(positions: list[dict[str, Any]] | None) -> dict[str, Any]:
    """Classify positions by LONG/SHORT/MIXED/FUTURES exposure and sum position-scaled Greeks."""
    if not positions:
        return {
            "direction": "NONE",
            "option_count": 0,
            "futures_count": 0,
            "short_credit_usd": 0.0,
            "long_cost_usd": 0.0,
            "short_mark_usd": 0.0,
            "long_mark_usd": 0.0,
            "kpi_entry_label": "Open P&L",
            "card_entry_label": "Combined Option Premium",
            "net_delta": 0.0,
            "net_gamma": 0.0,
            "net_theta": 0.0,
            "net_vega": 0.0,
        }

    opt_long = opt_short = fut_count = 0
    short_credit = long_cost = short_mark = long_mark = 0.0
    net_delta = net_gamma = net_theta = net_vega = 0.0
    for p in positions:
        sz = float(p.get("size") or 0)
        cv = float(p.get("contract_value") or 0.001)
        ep = float(p.get("entry_price") or 0)
        mp_raw = p.get("mark_price") if p.get("mark_price") is not None else p.get("exit_price")
        mp = float(mp_raw) if mp_raw is not None else ep
        sym = str(p.get("symbol") or p.get("product_symbol") or "")
        if _is_option_symbol(sym, p.get("contract_type")):
            if sz < 0:
                opt_short += 1
                short_credit += ep * abs(sz) * cv
                short_mark += mp * abs(sz) * cv
            elif sz > 0:
                opt_long += 1
                long_cost += ep * abs(sz) * cv
                long_mark += mp * abs(sz) * cv
        elif sz != 0:
            fut_count += 1
        g = p.get("greeks") or {}
        net_delta += float(g.get("delta") or 0)
        net_gamma += float(g.get("gamma") or 0)
        net_theta += float(g.get("theta") or 0)
        net_vega += float(g.get("vega") or 0)

    opt_count = opt_long + opt_short
    if opt_count > 0 and opt_short == opt_count and fut_count == 0:
        direction = "SHORT"
        kpi_lbl = "Combined Credit"
        card_lbl = "Combined Option Premium"
    elif opt_count > 0 and opt_long == opt_count and fut_count == 0:
        direction = "LONG"
        kpi_lbl = "Position Cost" if opt_count == 1 else "Combined Cost"
        card_lbl = "Position Entry Cost" if opt_count == 1 else "Combined Option Cost"
    elif opt_count > 0:
        direction = "MIXED"
        kpi_lbl = "Net Entry Value"
        card_lbl = "Combined Option Premium"
    elif fut_count > 0:
        net_fut_sz = sum(float(p.get("size") or 0) for p in positions)
        direction = "LONG_FUTURES" if net_fut_sz > 0 else ("SHORT_FUTURES" if net_fut_sz < 0 else "FUTURES")
        kpi_lbl = "Notional Exposure"
        card_lbl = "Futures Position Value"
    else:
        direction = "NONE"
        kpi_lbl = "Open P&L"
        card_lbl = "Combined Option Premium"

    return {
        "direction": direction,
        "option_count": opt_count,
        "futures_count": fut_count,
        "short_credit_usd": round(short_credit, 2),
        "long_cost_usd": round(long_cost, 2),
        "short_mark_usd": round(short_mark, 2),
        "long_mark_usd": round(long_mark, 2),
        "kpi_entry_label": kpi_lbl,
        "card_entry_label": card_lbl,
        "net_delta": round(net_delta, 6),
        "net_gamma": round(net_gamma, 6),
        "net_theta": round(net_theta, 4),
        "net_vega": round(net_vega, 4),
    }


def _compute_premium_and_spot_metrics(
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
    *,
    asset: str = "BTC",
) -> dict[str, Any]:
    """Compute combined entry/mark premium totals (pts & USD) and Entry -> Current/Exit spot move."""
    clean_spot = _resolve_spot_for_asset(asset, positions, spot_usd)
    if not positions:
        return {
            "entry_pts": None,
            "mark_pts": None,
            "entry_usd": None,
            "mark_usd": None,
            "decay_pts": None,
            "decay_pct": None,
            "entry_spot_usd": None,
            "current_spot_usd": clean_spot,
            "spot_delta_usd": None,
            "spot_delta_pct": None,
        }

    entry_pts = 0.0
    mark_pts = 0.0
    entry_usd = 0.0
    mark_usd = 0.0
    has_entry = False
    has_mark = False
    entry_spot: float | None = None

    for p in positions:
        sz = abs(float(p.get("size") or 0))
        cv = float(p.get("contract_value") or 0.001)
        ep = p.get("entry_price")
        mp = p.get("mark_price") if p.get("mark_price") is not None else p.get("exit_price")
        if ep is not None:
            has_entry = True
            ep_f = float(ep)
            entry_pts += ep_f
            entry_usd += ep_f * sz * cv
        if mp is not None:
            has_mark = True
            mp_f = float(mp)
            mark_pts += mp_f
            mark_usd += mp_f * sz * cv
        if entry_spot is None and p.get("entry_spot_usd"):
            pos_asset = _symbol_asset(str(p.get("symbol") or p.get("product_symbol") or "")) or asset
            if pos_asset == asset or asset in {"BTC & XAUT", "PORTFOLIO"}:
                cand_es = float(p["entry_spot_usd"])
                if _spot_valid_for_asset(pos_asset, cand_es):
                    entry_spot = cand_es

    decay_pts = round(entry_pts - mark_pts, 2) if (has_entry and has_mark) else None
    decay_pct = round(((entry_pts - mark_pts) / entry_pts) * 100.0, 1) if (has_entry and has_mark and entry_pts > 0) else None
    spot_delta_usd = round(clean_spot - entry_spot, 2) if (entry_spot and clean_spot) else None
    spot_delta_pct = round(((clean_spot - entry_spot) / entry_spot) * 100.0, 2) if (entry_spot and clean_spot and entry_spot > 0) else None

    return {
        "entry_pts": round(entry_pts, 2) if has_entry else None,
        "mark_pts": round(mark_pts, 2) if has_mark else None,
        "entry_usd": round(entry_usd, 2) if has_entry else None,
        "mark_usd": round(mark_usd, 2) if has_mark else None,
        "decay_pts": decay_pts,
        "decay_pct": decay_pct,
        "entry_spot_usd": round(entry_spot, 2) if entry_spot else None,
        "current_spot_usd": round(clean_spot, 2) if clean_spot else None,
        "spot_delta_usd": spot_delta_usd,
        "spot_delta_pct": spot_delta_pct,
    }


def _extract_guardrail_summary(
    details: dict[str, Any] | None,
    floor_pnl_usd: float | None,
    exp: dict[str, Any],
) -> str:
    """Summarize actual configured guardrails from details & floor_pnl_usd (never invent fake TP/SL)."""
    det = details or {}
    parts: list[str] = []
    if det.get("Hard SL / TP"):
        parts.append(f"Hard SL / TP: {det['Hard SL / TP']}")
    elif det.get("Hard Stop Loss") or det.get("Max Loss Limit"):
        sl_val = det.get("Hard Stop Loss") or det.get("Max Loss Limit")
        parts.append(f"Hard SL: {sl_val}")
    elif floor_pnl_usd is not None:
        lbl = "Locked Floor" if floor_pnl_usd >= 0 else "Hard SL Floor"
        parts.append(f"{lbl}: {_fmt_money(floor_pnl_usd, signed=True)}")

    for k in ("Protection Mode", "Breakeven Lock", "Trailing SL", "Locked Floor", "Trailing SL Calculation", "Floor Calculation"):
        if det.get(k) and k not in {"Locked Floor"} or (k == "Locked Floor" and det.get(k)):
            parts.append(f"{k}: {det[k]}")

    if parts:
        return " · ".join(parts) + "."
    if exp["direction"] == "LONG" and exp["long_cost_usd"] > 0:
        return f"No automated Hard SL/TP floor active; maximum expiry risk on long option cost is -${exp['long_cost_usd']:,.2f}."
    if exp["direction"] == "SHORT" and exp["short_credit_usd"] > 0:
        return f"No automated Hard SL/TP floor active; initial combined option credit is +${exp['short_credit_usd']:,.2f}."
    return "No automated Hard SL/TP floor configured for this position."


def _compute_pnl_behavior_and_confidence(
    positions: list[dict[str, Any]] | None,
    spot_usd: float | None,
    *,
    asset: str = "BTC",
    details: dict[str, Any] | None = None,
    floor_pnl_usd: float | None = None,
) -> dict[str, Any]:
    """Compute P&L behavior across spot shocks & time horizons, confidence %, and truthful guardrails."""
    exp = _classify_exposure(positions)
    clean_spot = _resolve_spot_for_asset(asset, positions, spot_usd)
    guardrail_txt = _extract_guardrail_summary(details, floor_pnl_usd, exp)

    if not positions or not clean_spot or clean_spot <= 0:
        return {
            "rows": [],
            "confidence_pct": 62,
            "confidence_label": "Moderate",
            "spot_breakeven": None,
            "tp_sl_summary": guardrail_txt,
            "behavior_summary": f"Track {asset} spot movement and execution prices closely against your active parameters.",
        }

    total_upnl = sum(float(p.get("unrealized_pnl_usd") or 0) for p in positions)
    net_delta = exp["net_delta"]
    net_gamma = exp["net_gamma"]
    net_theta = exp["net_theta"]
    total_credit = exp["short_credit_usd"]
    total_cost = exp["long_cost_usd"]
    meta = payoff_chart_metadata(positions, clean_spot)
    parsed_legs = meta["parsed"] if meta else []
    futures_legs = meta.get("futures_legs", []) if meta else []

    rows: list[dict[str, Any]] = []
    for pct in (-2.0, -1.0, 0.0, 1.0, 2.0):
        shock_spot = round(clean_spot * (1.0 + pct / 100.0), 2)
        ds = shock_spot - clean_spot
        raw_now = total_upnl + net_delta * ds + 0.5 * net_gamma * (ds ** 2)
        # Enforce option premium non-negativity bounds on immediate mark shock
        if exp["direction"] == "LONG" and total_cost > 0:
            raw_now = max(-total_cost, raw_now)
        elif exp["direction"] == "SHORT" and total_credit > 0:
            raw_now = min(total_credit, raw_now)
        now_pnl = round(raw_now, 2)
        if parsed_legs or futures_legs:
            exp_pnl_val = 0.0
            for opt_type, strike, sz, entry_px, cv in parsed_legs:
                intrinsic = max(0.0, shock_spot - strike) if opt_type == "C" else max(0.0, strike - shock_spot)
                exp_pnl_val += ((entry_px - intrinsic) if sz < 0 else (intrinsic - entry_px)) * abs(sz) * cv
            for sz, _ep, cv, upnl in futures_legs:
                exp_pnl_val += upnl + sz * cv * ds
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

    conf = 66
    basis = total_credit or total_cost
    if basis > 0:
        pnl_ratio = total_upnl / basis
        if pnl_ratio >= 0.2:
            conf += 10
        elif pnl_ratio <= -0.3:
            conf -= 14
        elif pnl_ratio < 0:
            conf -= 6
    if parsed_legs:
        avg_strike = sum(leg[1] for leg in parsed_legs) / len(parsed_legs)
        dist_pct = abs(clean_spot - avg_strike) / avg_strike * 100.0 if avg_strike > 0 else 0.0
        if exp["direction"] == "SHORT":
            if dist_pct <= 0.6:
                conf += 8
            elif dist_pct >= 1.5:
                conf -= 12
        elif exp["direction"] == "LONG":
            # Long option benefits from strong ITM/move or suffers far OTM near expiry
            if dist_pct >= 3.0 and total_upnl <= 0:
                conf -= 10
            elif total_upnl > 0:
                conf += 6
    conf = max(35, min(88, conf))
    conf_label = "High" if conf >= 75 else ("Moderate-High" if conf >= 65 else ("Moderate" if conf >= 50 else "Low / Cautious"))

    spot_be = None
    if len(parsed_legs) == 1:
        opt_type, strike, sz, entry_px, _cv = parsed_legs[0]
        be_px = round(strike + entry_px if opt_type == "C" else strike - entry_px, 2)
        dir_txt = "Above" if ((opt_type == "C" and sz > 0) or (opt_type == "P" and sz < 0)) else "Below"
        spot_be = f"{dir_txt} ${be_px:,.2f}"
    elif meta and meta.get("breakevens"):
        bes = meta["breakevens"]
        if len(bes) >= 2:
            spot_be = f"${min(bes):,.0f} – ${max(bes):,.0f}"
        elif len(bes) == 1:
            spot_be = f"${bes[0]:,.2f}"
    elif parsed_legs and total_credit > 0:
        avg_strike = sum(leg[1] for leg in parsed_legs) / len(parsed_legs)
        total_qty = sum(abs(leg[2]) * leg[4] for leg in parsed_legs) / max(1, len(parsed_legs))
        pts_cushion = (total_credit / total_qty) if total_qty > 0 else 0.0
        if pts_cushion > 0:
            spot_be = f"${avg_strike - pts_cushion:,.0f} – ${avg_strike + pts_cushion:,.0f}"

    exp_rem = next((str(p.get("expiry_remaining")) for p in positions if p.get("expiry_remaining")), "expiry")
    theta_str = f"{'+' if net_theta >= 0 else '-'}${abs(net_theta):.2f}/day" if net_theta != 0 else "minimal theta"
    if exp["direction"] == "LONG":
        behavior_summary = (
            f"Long option position carries {theta_str} time decay toward {exp_rem}, so holding flat erodes option value "
            f"while a directional move past breakeven{f' ({spot_be})' if spot_be else ''} builds intrinsic payoff."
        )
    elif exp["direction"] == "SHORT":
        behavior_summary = (
            f"Short option position earns {theta_str} time decay toward {exp_rem} while {asset} stays inside breakeven"
            f"{f' ({spot_be})' if spot_be else ''}; moves beyond ±1.5%–2.0% expand gamma risk."
        )
    elif futures_legs and not parsed_legs:
        behavior_summary = (
            f"Linear futures exposure moves ~${abs(sum(sz * cv for sz, _, cv, _ in futures_legs)):,.4f} per $1 move in {asset} "
            f"with zero option time decay."
        )
    else:
        behavior_summary = (
            f"Combined portfolio has net delta {net_delta:+.4f}, gamma {net_gamma:+.6f}, and {theta_str} time decay toward {exp_rem}."
        )

    return {
        "rows": rows,
        "confidence_pct": conf,
        "confidence_label": conf_label,
        "spot_breakeven": spot_be,
        "tp_sl_summary": guardrail_txt,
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
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    clean_spot = _resolve_spot_for_asset(asset, positions, spot_usd)
    spot_txt = f"${clean_spot:,.2f}" if clean_spot else "unavailable"
    net_after_fees = round(pnl_usd - fees_usd, 2) if (pnl_usd is not None and fees_usd is not None) else pnl_usd
    pm = _compute_premium_and_spot_metrics(positions, clean_spot, asset=asset)
    exp = _classify_exposure(positions)
    model_short = _short_model_name(configured_model)

    if category == "test":
        return {"category": "test", "source": "SMTP Verification", "model_short": "System", "next_steps": []}

    if category == "incident":
        is_estop = "EMERGENCY" in event_type.upper()
        pos_cnt = len(positions or [])
        return {
            "category": "incident",
            "source": "Operational Risk Engine",
            "model_short": model_short,
            "confidence_pct": 85 if pos_cnt == 0 else 45,
            "confidence_label": "Contained" if pos_cnt == 0 else "Attention Needed",
            "sections": [
                ("Incident Root Cause", subtitle or f"{event_type} triggered on {title}."),
                (
                    "Current Exposure & Safety",
                    f"{pos_cnt} position(s) reported at check time ({asset} spot {spot_txt}). "
                    + ("Emergency Stop switched trading mode to Close-Only." if is_estop else "Confirm open orders and position state on Delta Exchange before re-enabling automation."),
                ),
            ],
            "next_steps": [
                "Inspect System Health and Algo Logs for the exact exchange/API error code.",
                "Verify Delta Exchange India open orders & positions tab has no unintended legs.",
                "Confirm API IP whitelist and margin availability before resuming live trading.",
            ],
        }

    if category == "exit":
        gross_txt = _fmt_money(pnl_usd, signed=True) if pnl_usd is not None else "unavailable"
        fees_txt = _fmt_money(fees_usd) if fees_usd is not None else "unavailable"
        net_txt = _fmt_money(net_after_fees, signed=True) if net_after_fees is not None else gross_txt
        capture_note = ""
        if peak_pnl_usd is not None and peak_pnl_usd > 0 and pnl_usd is not None:
            pct_cap = round((pnl_usd / peak_pnl_usd) * 100.0, 1)
            capture_note = f" Gross captured {pct_cap}% of the {_fmt_money(peak_pnl_usd, signed=True)} peak."
        prem_note = ""
        if pm["entry_pts"] is not None and pm["mark_pts"] is not None:
            prem_note = f" Combined premium moved from {pm['entry_pts']:.2f} pts (${pm['entry_usd']:.2f}) at entry to {pm['mark_pts']:.2f} pts (${pm['mark_usd']:.2f}) at exit."
        spot_note = ""
        if pm["entry_spot_usd"] and pm["current_spot_usd"]:
            spot_note = f" {asset} spot moved from ${pm['entry_spot_usd']:,.2f} at entry to ${pm['current_spot_usd']:,.2f} at exit ({pm['spot_delta_pct']:+.2f}%)."

        is_net_pos = (net_after_fees or 0.0) > 0
        is_gross_pos_fee_neg = (pnl_usd or 0.0) > 0 and not is_net_pos
        conf = 82 if is_net_pos else (58 if is_gross_pos_fee_neg else (68 if pnl_usd is None else 44))
        conf_lbl = "Profitable Close" if is_net_pos else ("Fee-Negative Close" if is_gross_pos_fee_neg else ("Order Submitted" if pnl_usd is None else "Loss Contained"))
        eff_note = (
            f"Close order submitted cleanly ({subtitle})."
            if pnl_usd is None
            else (
                f"Net profit remained positive ({net_txt}) after {fees_txt} est. fees."
                if is_net_pos
                else (
                    f"Positive gross ({gross_txt}) turned negative ({net_txt}) after {fees_txt} est. fees, indicating the exit floor was too tight relative to fee drag."
                    if is_gross_pos_fee_neg
                    else f"Loss contained at {net_txt} net (including {fees_txt} est. fees)."
                )
            )
        )
        return {
            "category": "exit",
            "source": "Post-Trade Review",
            "model_short": model_short,
            "confidence_pct": conf,
            "confidence_label": conf_lbl,
            "sections": [
                ("Exit Outcome Summary", f"{event_type} closed all legs at {gross_txt} gross ({net_txt} net).{capture_note}{spot_note}{prem_note}" if pnl_usd is not None else f"{event_type}: {subtitle}"),
                ("Execution & Fee Efficiency", eff_note),
            ],
            "next_steps": [
                "Ensure Breakeven / Trailing floors exceed estimated round-trip fees plus minimum buffer before locking exits." if is_gross_pos_fee_neg else "Verify closed trade fills and updated realized P&L in Portfolio History.",
                f"Review {asset} spot levels around {spot_txt} before scheduling or opening the next trade.",
            ],
        }

    if category == "protection_lock":
        cushion = round((pnl_usd or 0.0) - (floor_pnl_usd or 0.0), 2) if (pnl_usd is not None and floor_pnl_usd is not None) else None
        cushion_txt = f" Safety cushion above floor: {_fmt_money(cushion, signed=True)}." if cushion is not None else ""
        prem_txt = f" Combined premium moved from {pm['entry_pts']:.2f} pts to {pm['mark_pts']:.2f} pts." if (pm["entry_pts"] and pm["mark_pts"]) else ""
        return {
            "category": "protection_lock",
            "source": "Protection Monitor",
            "model_short": model_short,
            "confidence_pct": 78 if (floor_pnl_usd or 0) > (fees_usd or 0) else 64,
            "confidence_label": "Profit Protected",
            "sections": [
                ("Locked Floor & Cushion", f"Protective floor is locked at {_fmt_money(floor_pnl_usd, signed=True)} with open P&L at {_fmt_money(pnl_usd, signed=True)} (peak {_fmt_money(peak_pnl_usd, signed=True)}).{cushion_txt}{prem_txt}"),
                (f"{asset} Risk Outlook", f"{asset} spot is at {spot_txt}" + (f" (entry ${pm['entry_spot_usd']:,.2f}, {pm['spot_delta_pct']:+.2f}%)." if pm["entry_spot_usd"] else ".") + " Profit protection will exit automatically if open P&L drops below the locked floor."),
            ],
            "next_steps": [
                f"Hold open legs while P&L stays above {_fmt_money(floor_pnl_usd, signed=True)}; protection checks run automatically.",
                "Avoid manual early exit unless price action breaks cleanly against your open exposure.",
            ],
        }

    # Entry / Open position / Order receipt
    if not positions:
        return {
            "category": "entry",
            "source": "Order Execution Desk",
            "model_short": model_short,
            "confidence_pct": 75,
            "confidence_label": "Order Submitted",
            "sections": [
                ("Order Confirmation", subtitle or f"{event_type} submitted on {title} ({asset} spot {spot_txt})."),
                ("Risk Guardrails", _extract_guardrail_summary(details, floor_pnl_usd, exp)),
            ],
            "next_steps": [
                "Confirm fill status and open position size under Active Positions.",
                "Verify Balance Protection limits match your intended exposure.",
            ],
        }

    quant = _compute_pnl_behavior_and_confidence(positions, clean_spot, asset=asset, details=details, floor_pnl_usd=floor_pnl_usd)
    entry_usd_val = pm["entry_usd"] or 0.0
    exp_str = next((str(p.get("expiry_remaining")) for p in positions if p.get("expiry_remaining")), "expiry")
    if exp["direction"] == "SHORT" and entry_usd_val > 0:
        trade_pred = (
            f"Verdict: HOLD & MONITOR. Combined entry credit is ${entry_usd_val:,.2f} ({pm['entry_pts']:.2f} pts); "
            f"expected theta capture over {exp_str} is +${round(entry_usd_val * 0.25, 2):,.2f} to +${round(entry_usd_val * 0.60, 2):,.2f} "
            f"while {asset} holds near {spot_txt}."
        )
    elif exp["direction"] == "LONG" and entry_usd_val > 0:
        trade_pred = (
            f"Verdict: MONITOR CLOSELY. Long option cost is ${entry_usd_val:,.2f} ({pm['entry_pts']:.2f} pts; current mark ${pm['mark_usd'] or entry_usd_val:,.2f}); "
            f"open P&L is {_fmt_money(pnl_usd, signed=True)} with theta decay at {'-' if exp['net_theta'] < 0 else '+'}${abs(exp['net_theta']):,.2f}/day over {exp_str}."
        )
    else:
        trade_pred = f"Verdict: MONITOR. Track {asset} spot ({spot_txt}) vs entry levels over {exp_str}; current open P&L is {_fmt_money(pnl_usd, signed=True)}."

    pos_line = f"{asset} spot is {spot_txt}."
    if pm["entry_spot_usd"] and clean_spot:
        pos_line = f"{asset} spot moved from ${pm['entry_spot_usd']:,.2f} at entry to {spot_txt} ({pm['spot_delta_pct']:+.2f}%)."
    if exp["direction"] == "SHORT":
        pos_line += f" Short exposure carries net theta +${max(0.0, exp['net_theta']):,.2f}/day and gamma {exp['net_gamma']:+.6f}."
    elif exp["direction"] == "LONG":
        pos_line += f" Long option exposure carries net delta {exp['net_delta']:+.4f}, gamma {exp['net_gamma']:+.6f}, and theta {'-' if exp['net_theta'] < 0 else '+'}${abs(exp['net_theta']):,.2f}/day."

    return {
        "category": "entry",
        "source": "Quantitative Risk Engine",
        "model_short": model_short,
        "confidence_pct": quant["confidence_pct"],
        "confidence_label": quant["confidence_label"],
        "pnl_matrix": quant["rows"],
        "sections": [
            (f"Current {asset} Price & Strike Positioning", pos_line),
            ("P&L vs. Time & Spot Behavior", quant["behavior_summary"]),
            ("Trade Trajectory & Verdict", trade_pred),
            ("Risk Guardrails", quant["tp_sl_summary"]),
        ],
        "next_steps": [
            f"Watch {asset} spot relative to breakeven ({quant['spot_breakeven'] or '±1.2%'}).",
            "Monitor unrealized P&L against configured Hard SL / Trailing SL guardrails.",
            "Review remaining time to expiry before holding through low-liquidity windows.",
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
        return {"category": "test", "source": "SMTP Verification", "model_short": "System", "next_steps": []}

    clean_spot = _resolve_spot_for_asset(asset, positions, spot_usd)
    api_key, model = resolve_user_nim_credentials(account) if account is not None else (None, "")
    quant = (
        _compute_pnl_behavior_and_confidence(positions, clean_spot, asset=asset, details=details, floor_pnl_usd=floor_pnl_usd)
        if (category == "entry" and positions)
        else None
    )
    pm = _compute_premium_and_spot_metrics(positions, clean_spot, asset=asset)
    exp = _classify_exposure(positions)
    if not api_key or (category == "entry" and not positions):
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
            spot_usd=clean_spot,
            positions=positions,
            configured_model=model,
            details=details,
        )

    pos_summary = [
        {
            "symbol": p.get("symbol") or p.get("product_symbol"),
            "side": p.get("side") or ("short" if float(p.get("size") or 0) < 0 else "long"),
            "size": p.get("size"),
            "contract_value": p.get("contract_value"),
            "entry_price": p.get("entry_price"),
            "mark_price": p.get("mark_price") if p.get("mark_price") is not None else p.get("exit_price"),
            "pnl_usd": p.get("unrealized_pnl_usd"),
            "entry_spot_usd": (
                p.get("entry_spot_usd")
                if p.get("entry_spot_usd") and _spot_valid_for_asset(asset, float(p["entry_spot_usd"]))
                else None
            ),
            "expiry_remaining": p.get("expiry_remaining"),
            "position_scaled_greeks_usd": p.get("greeks"),
        }
        for p in (positions or [])[:6]
    ]
    net_after = round(pnl_usd - fees_usd, 2) if (pnl_usd is not None and fees_usd is not None) else pnl_usd
    ctx: dict[str, Any] = {
        "category": category,
        "event_type": event_type,
        "asset": asset,
        "exposure_direction": exp["direction"],
        "title": title,
        "subtitle": subtitle,
        "mode": mode,
        "entry_spot_usd": pm["entry_spot_usd"],
        f"current_or_exit_{asset.lower()}_spot_usd": clean_spot,
        "spot_change_pct": pm["spot_delta_pct"],
        "entry_premium_pts": pm["entry_pts"],
        "entry_premium_usd": pm["entry_usd"],
        "current_or_exit_premium_pts": pm["mark_pts"],
        "current_or_exit_premium_usd": pm["mark_usd"],
        "position_scaled_net_delta_usd_per_dollar": exp["net_delta"],
        "position_scaled_net_gamma": exp["net_gamma"],
        "position_scaled_net_theta_usd_per_day": exp["net_theta"],
        "gross_pnl_usd": pnl_usd,
        "est_roundtrip_fees_usd": fees_usd,
        "net_after_fees_usd": net_after,
        "is_net_profitable": (net_after > 0) if net_after is not None else None,
        "peak_pnl_usd": peak_pnl_usd,
        "locked_floor_usd": floor_pnl_usd,
        "active_guardrails": _extract_guardrail_summary(details, floor_pnl_usd, exp),
        "details": details or {},
        "positions": pos_summary,
    }
    if quant is not None:
        ctx["quant_pnl_matrix"] = quant["rows"]
        ctx["quant_spot_breakeven"] = quant["spot_breakeven"]

    if category == "exit":
        sys_prompt = (
            f"You are an institutional {asset} derivatives post-trade analyst. The trade is ALREADY CLOSED. "
            "Never call the trade a net loss if is_net_profitable is true (net_after_fees_usd > 0). Do NOT predict future expiry P&L or say HOLD. "
            "Cite exact entry/exit premium, entry-to-exit spot move, gross P&L, fees, and net P&L from ctx. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100), "confidence_label" ("Profitable Close" if is_net_profitable else "Fee-Negative Close" or "Loss Contained"), '
            '"outcome_summary" (2 concise sentences on trigger, entry->exit spot move, and premium change), '
            '"execution_efficiency" (2 concise sentences comparing peak capture %, gross P&L, fees, and net realized P&L), '
            '"next_steps" (array of 3 short concrete post-trade improvements).'
        )
        user_msg = f"Review this CLOSED trade exit:\n{ctx}"
    elif category == "protection_lock":
        sys_prompt = (
            f"You are an institutional {asset} options risk manager. A protective profit floor just locked/ratcheted on an open position. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100 safety score), "confidence_label" ("Profit Protected" / "Tight Cushion"), '
            '"cushion_analysis" (2 sentences comparing open P&L, locked floor, premium movement, and safety cushion), '
            '"ratchet_outlook" (2 sentences on entry->current spot move and trailing ratchet vs pullback risk), '
            '"next_steps" (array of 2-3 short monitoring actions).'
        )
        user_msg = f"Analyze this profit floor lock event:\n{ctx}"
    elif category == "incident":
        sys_prompt = (
            "You are a trading infrastructure & risk reliability engineer. An operational error or Emergency Stop occurred. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100 containment score), "confidence_label" ("Contained" / "Action Required"), '
            '"root_cause" (2 sentences explaining the error or emergency trigger), '
            '"exposure_status" (2 sentences confirming whether open positions remain exposed or closed), '
            '"next_steps" (array of 3 immediate verification steps).'
        )
        user_msg = f"Diagnose this trading incident:\n{ctx}"
    else:
        side_note = (
            "This is a LONG option position (premium paid is entry cost/max loss at expiry; negative theta hurts P&L over time)."
            if exp["direction"] == "LONG"
            else (
                "This is a SHORT option position (entry premium is credit collected; positive theta helps P&L while spot holds)."
                if exp["direction"] == "SHORT"
                else f"Exposure direction is {exp['direction']}."
            )
        )
        sys_prompt = (
            f"You are an institutional {asset} derivatives strategist for Delta Exchange India. {side_note} "
            "Never invent SL, TP, or Breakeven levels that are not in active_guardrails or ctx; state only configured numbers. "
            "Note that position_scaled_net_theta_usd_per_day is already scaled for total contract size in USD/day. "
            'Return ONLY JSON with keys: "confidence_pct" (0-100), "confidence_label" ("High"/"Moderate-High"/"Moderate"/"Cautious"), '
            '"spot_analysis" (2 concise sentences on current spot, strike distance, entry credit/cost accurately labeled, & Greeks exposure), '
            '"pnl_behavior" (2 sentences on actual net theta effect and quant_pnl_matrix breakevens), '
            '"verdict" (2 sentences stating current P&L / trajectory and explicit HOLD/MONITOR verdict), '
            '"risk_guardrails" (1-2 sentences quoting active_guardrails accurately without inventing unconfigured TP/SL numbers), '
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
        if category == "exit" and net_after is not None:
            conf_lbl = "Profitable Close" if net_after > 0 else ("Fee-Negative Close" if (pnl_usd or 0) > 0 else "Loss Contained")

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
                "source": "AI Analysis",
                "model_short": _short_model_name(used_model),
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
        spot_usd=clean_spot,
        positions=positions,
        configured_model=model,
        details=details,
    )


def _build_kpi_items(
    *,
    category: str,
    event_type: str,
    asset: str,
    pnl_usd: float | None,
    fees_usd: float | None,
    net_after_fees: float | None,
    peak_pnl_usd: float | None,
    floor_pnl_usd: float | None,
    spot_usd: float | None,
    pm: dict[str, Any],
    positions: list[dict[str, Any]] | None,
    details: dict[str, Any],
) -> list[tuple[str, str, str]]:
    """Return (label, value, hex_color) cards specific to this email category, avoiding blank dashes."""
    pnl_col = "#10b981" if (pnl_usd or 0) > 0 else ("#ef4444" if (pnl_usd or 0) < 0 else "#475569")
    net_col = "#10b981" if (net_after_fees or 0) > 0 else ("#ef4444" if (net_after_fees or 0) < 0 else "#475569")
    spot_txt = str(details.get("_spot_summary") or (f"${spot_usd:,.2f}" if spot_usd else "—"))
    exp = _classify_exposure(positions)
    spot_label = str(details.get("_spot_label") or f"{asset} Spot")

    if category == "test":
        return [
            ("SMTP Status", "Connected", "#10b981"),
            ("Recipient", str(details.get("Recipient") or "Configured"), "#0f172a"),
            ("TLS Security", str(details.get("TLS") or "Enabled"), "#0284c7"),
        ]
    if category == "incident":
        cards = [
            ("Open / Affected", f"{len(positions or [])} leg(s)", "#dc2626" if positions else "#0f172a"),
            (spot_label, spot_txt, "#0f172a"),
        ]
        if pnl_usd is not None:
            cards.append(("Unrealized P&L", _fmt_money(pnl_usd, signed=True), pnl_col))
        elif details.get("Paused Algos"):
            cards.append(("Paused Algos", str(details["Paused Algos"]), "#0f172a"))
        return cards
    if category == "digest":
        return [
            ("Wallet Balance", str(details.get("Wallet Balance") or "—").split(" ")[0], "#0f172a"),
            ("Open P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
            ("Today Net", str(details.get("_today_net") or _fmt_money(pnl_usd, signed=True)), "#10b981" if "+" in str(details.get("_today_net") or "") else "#0f172a"),
            ("Yesterday Net", str(details.get("_yest_net") or "—"), "#475569"),
            ("Today Fees", _fmt_money(fees_usd), "#475569"),
            (spot_label, spot_txt, "#0f172a"),
        ]
    if category == "exit":
        ev_u = event_type.upper()
        cards: list[tuple[str, str, str]] = []
        if pnl_usd is not None:
            cards.append(("Realized Gross", _fmt_money(pnl_usd, signed=True), pnl_col))
        if fees_usd is not None:
            cards.append(("Est. Fees", _fmt_money(fees_usd), "#475569"))
        if net_after_fees is not None:
            cards.append(("Net After Fees", _fmt_money(net_after_fees, signed=True), net_col))
        if peak_pnl_usd is not None:
            cards.append(("Peak P&L", _fmt_money(peak_pnl_usd, signed=True), "#10b981"))
        if floor_pnl_usd is not None:
            fl_lbl = "Target TP" if "TAKE PROFIT" in ev_u else ("Hard SL" if "STOP LOSS" in ev_u else "Trigger Floor")
            cards.append((fl_lbl, _fmt_money(floor_pnl_usd, signed=True), "#10b981" if "TAKE PROFIT" in ev_u else ("#b45309" if floor_pnl_usd >= 0 else "#ef4444")))
        if not cards and details.get("Symbol"):
            cards.append(("Contract", str(details["Symbol"]), "#0f172a"))
        if not cards and details.get("Closed Size") is not None:
            cards.append(("Closed Size", f"{details['Closed Size']} lots", "#0f172a"))
        cards.append((f"Exit {asset} Spot" if asset not in {"BTC & XAUT", "PORTFOLIO"} else spot_label, spot_txt, "#0f172a"))
        return cards
    if category == "protection_lock":
        cushion = round((pnl_usd or 0.0) - (floor_pnl_usd or 0.0), 2) if (pnl_usd is not None and floor_pnl_usd is not None) else None
        return [
            ("Open P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
            ("Locked Floor", _fmt_money(floor_pnl_usd, signed=True), "#0284c7"),
            ("Peak P&L", _fmt_money(peak_pnl_usd, signed=True), "#10b981"),
            ("Floor Cushion", _fmt_money(cushion, signed=True), "#10b981" if (cushion or 0) > 0 else "#f59e0b"),
            ("Est. Fees", _fmt_money(fees_usd), "#475569"),
            (spot_label, spot_txt, "#0f172a"),
        ]

    # entry (fresh trade, straddle, manual order, or active position AI brief)
    if not positions:
        cards = []
        if details.get("Symbol"):
            cards.append(("Symbol", str(details["Symbol"]), "#0f172a"))
        if details.get("Side") and details.get("Size") is not None:
            side_str = str(details["Side"]).upper()
            cards.append(("Side & Size", f"{side_str} {details['Size']}", "#047857" if side_str == "BUY" else "#b91c1c"))
        if details.get("Limit Price") is not None:
            px_raw = details["Limit Price"]
            px_txt = px_raw if isinstance(px_raw, str) else f"${float(px_raw):,.2f}"
            cards.append(("Order Price", str(px_txt), "#0f172a"))
        if fees_usd is not None:
            cards.append(("Est. Fee", _fmt_money(fees_usd), "#475569"))
        cards.append((spot_label, spot_txt, "#0f172a"))
        return cards

    comb_prem_txt = f"${pm['entry_usd']:,.2f} ({pm['entry_pts']:.2f} pts)" if pm["entry_usd"] is not None else _fmt_money(pnl_usd, signed=True)
    is_brief = "BRIEF" in event_type.upper() or (
        pm["entry_spot_usd"] is not None
        and spot_usd is not None
        and abs(pm["entry_spot_usd"] - spot_usd) > 0.01
    )
    entry_spot_lbl = f"Current {asset} Spot" if is_brief else f"Entry {asset} Spot"
    cards = [
        (exp["kpi_entry_label"] if pm["entry_usd"] else "Open P&L", comb_prem_txt, "#0284c7" if pm["entry_usd"] else pnl_col),
        ("Open P&L", _fmt_money(pnl_usd, signed=True), pnl_col),
    ]
    if fees_usd is not None:
        cards.append(("Est. Fees", _fmt_money(fees_usd), "#475569"))
    if floor_pnl_usd is not None:
        fl_lbl = "Locked Floor" if floor_pnl_usd >= 0 else "Hard SL Floor"
        cards.append((fl_lbl, _fmt_money(floor_pnl_usd, signed=True), "#0284c7" if floor_pnl_usd >= 0 else "#ef4444"))
    cards.append((entry_spot_lbl, spot_txt, "#0f172a"))
    return cards


def _render_html_bar_row(label: str, value_str: str, pct: float, bar_color: str, negative: bool = False) -> str:
    width_pct = max(4, min(100, round(pct)))
    val_col = bar_color if not negative else "#ef4444"
    return (
        f'<table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">'
        f"<tr>"
        f'<td style="width:120px;font-size:12px;font-weight:600;color:#334155;padding-right:10px;white-space:nowrap;">{html.escape(label)}</td>'
        f'<td style="padding-right:10px;">'
        f'<div style="width:100%;background:#f1f5f9;border-radius:999px;height:12px;overflow:hidden;">'
        f'<div style="width:{width_pct}%;background:{bar_color};height:12px;border-radius:999px;"></div>'
        f"</div>"
        f"</td>"
        f'<td align="right" style="width:82px;font-size:12px;font-weight:700;color:{val_col};white-space:nowrap;">{html.escape(value_str)}</td>'
        f"</tr>"
        f"</table>"
    )


def _render_infographic_html(
    *,
    category: str,
    asset: str,
    pnl_usd: float | None,
    fees_usd: float | None,
    net_after_fees: float | None,
    peak_pnl_usd: float | None,
    floor_pnl_usd: float | None,
    spot_usd: float | None,
    pm: dict[str, Any],
    positions: list[dict[str, Any]] | None,
    digest_stats: dict[str, Any] | None,
    charts: list[tuple[str, bytes, str]],
    details: dict[str, Any] | None = None,
) -> str:
    """Render event-focused crisp HTML/CSS infographic cards + 2x Payoff PNG when applicable."""
    blocks: list[str] = []

    # 1. Combined Premium / Position Value + Spot Journey Strip
    exp = _classify_exposure(positions)
    if category in {"entry", "protection_lock", "exit"} and (pm["entry_pts"] is not None or pm["entry_spot_usd"] is not None):
        cards: list[str] = []
        if pm["entry_pts"] is not None:
            if category == "entry":
                prem_body = f"${pm['entry_usd']:,.2f} ({pm['entry_pts']:.2f} pts)"
                prem_sub = (
                    f"Current mark ${pm['mark_usd']:,.2f} ({pm['mark_pts']:.2f} pts)"
                    if pm["mark_pts"] is not None
                    else f"{exp['direction'].title()} option entry"
                )
            else:
                decay_txt = f" · {pm['decay_pct']:+.1f}% decay" if pm["decay_pct"] is not None else ""
                prem_body = f"${pm['entry_usd']:,.2f} → ${pm['mark_usd']:,.2f}" if pm["mark_usd"] is not None else f"${pm['entry_usd']:,.2f}"
                prem_sub = f"{pm['entry_pts']:.2f} pts → {pm['mark_pts']:.2f} pts{decay_txt}" if pm["mark_pts"] is not None else f"{pm['entry_pts']:.2f} pts total"
            cards.append(
                f'<div class="split-card" style="display:inline-block;vertical-align:top;width:48%;min-width:220px;margin:4px 1%;box-sizing:border-box;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:11px 14px;text-align:left;">'
                f'<div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">{html.escape(exp["card_entry_label"])}</div>'
                f'<div style="font-size:15px;font-weight:700;color:#0f172a;margin-top:4px;">{html.escape(prem_body)}</div>'
                f'<div style="font-size:12px;color:#475569;margin-top:3px;">{html.escape(prem_sub)}</div>'
                f"</div>"
            )
        if pm["entry_spot_usd"] is not None or pm["current_spot_usd"] is not None:
            e_sp = pm["entry_spot_usd"]
            c_sp = pm["current_spot_usd"]
            if e_sp and c_sp:
                sp_body = f"${e_sp:,.2f} → ${c_sp:,.2f}"
                sp_col = "#10b981" if abs(pm["spot_delta_pct"] or 0) <= 1.0 else "#f59e0b"
                sp_sub = f"{pm['spot_delta_usd']:+,.2f} ({pm['spot_delta_pct']:+.2f}%) since entry"
            else:
                val = c_sp or e_sp or 0.0
                sp_body = f"${val:,.2f}"
                sp_col = "#475569"
                sp_sub = f"{asset} Spot"
            cards.append(
                f'<div class="split-card" style="display:inline-block;vertical-align:top;width:48%;min-width:220px;margin:4px 1%;box-sizing:border-box;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:11px 14px;text-align:left;">'
                f'<div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">{asset} Spot (Entry → {"Exit" if category == "exit" else "Current"})</div>'
                f'<div style="font-size:15px;font-weight:700;color:#0f172a;margin-top:4px;">{html.escape(sp_body)}</div>'
                f'<div style="font-size:12px;color:{sp_col};font-weight:600;margin-top:3px;">{html.escape(sp_sub)}</div>'
                f"</div>"
            )
        if cards:
            blocks.append(f'<div style="text-align:center;margin-bottom:8px;">{"".join(cards)}</div>')

    # 1b. Trade Timing (Entry Time, Exit Time & Holding Duration) Highlight Card
    _det = details or {}
    _entry_t = str(_det.get("Entry Time (IST)") or _det.get("Executed (IST)") or "").strip()
    _exit_t = str(_det.get("Exit Time (IST)") or "").strip()
    _dur_t = str(_det.get("Holding Duration") or _det.get("Elapsed Duration") or "").strip()
    _win_t = str(_det.get("Scheduled Window") or _det.get("Window") or "").strip()
    if (_entry_t and _entry_t != "—") or (_exit_t and _exit_t != "—") or _win_t:
        if _entry_t and _entry_t != "—" and _exit_t and _exit_t != "—":
            timing_body = f"{_entry_t} → {_exit_t}"
        elif _entry_t and _entry_t != "—":
            timing_body = f"Entered {_entry_t}"
        elif _exit_t and _exit_t != "—":
            timing_body = f"Exited {_exit_t}"
        else:
            timing_body = f"Window {_win_t}"
        sub_parts = []
        if _dur_t and _dur_t != "—":
            sub_parts.append(f"Held {_dur_t}")
        if _win_t:
            sub_parts.append(f"Window {_win_t}")
        timing_sub = " · ".join(sub_parts) if sub_parts else "IST Exchange Timing"
        blocks.append(
            f'<div style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid #2563eb;border-radius:8px;padding:11px 14px;margin-bottom:10px;text-align:left;">'
            f'<div style="font-size:10px;font-weight:700;color:#475569;text-transform:uppercase;letter-spacing:0.05em;">Trade Timing (IST)</div>'
            f'<div style="font-size:14px;font-weight:700;color:#0f172a;margin-top:4px;">{html.escape(timing_body)}</div>'
            f'<div style="font-size:12px;color:#475569;margin-top:3px;">{html.escape(timing_sub)}</div>'
            f"</div>"
        )

    # 2. Entry Payoff Curve (2x smooth PNG + crisp HTML axis/legend)
    if category == "entry" and charts:
        meta = payoff_chart_metadata(positions, spot_usd)
        cid, _, alt = charts[0]
        sp = spot_usd or 0.0
        axis_html = ""
        if meta and sp > 0:
            ticks = [(-4, sp * 0.96), (-2, sp * 0.98), (0, sp), (2, sp * 1.02), (4, sp * 1.04)]
            tick_cells = "".join(
                f'<td align="center" style="font-size:11px;color:{"#1d4ed8" if p == 0 else "#64748b"};font-weight:{"700" if p == 0 else "500"};padding-top:6px;">'
                f'{p:+d}%<br/><span style="color:#94a3b8;font-size:10px;">${v:,.0f}</span></td>'
                for p, v in ticks
            )
            axis_html = f'<table width="100%" cellpadding="0" cellspacing="0"><tr>{tick_cells}</tr></table>'
        max_exp_val = meta["max_pnl"] if meta else None
        max_exp_col = "#047857" if (max_exp_val or 0) >= 0 else "#dc2626"
        blocks.append(
            f'<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-top:6px;">'
            f'<div style="margin-bottom:8px;">'
            f'<span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;">{asset} Payoff at Expiry vs Spot</span>'
            f'<span style="float:right;font-size:11px;color:#64748b;">Max Expiry (±4%): <strong style="color:{max_exp_col};">{_fmt_money(max_exp_val, signed=True)}</strong></span>'
            f"</div>"
            f'<img class="chart-img" src="cid:{html.escape(cid)}" alt="{html.escape(alt)}" style="width:100%;height:auto;display:block;border-radius:6px;" />'
            f"{axis_html}"
            f"</div>"
        )

    # 3. Exit / Protection Crisp HTML Proportional Bar Infographic
    if category in {"exit", "protection_lock"} and pnl_usd is not None:
        items: list[tuple[str, float, str, bool]] = []
        if peak_pnl_usd is not None:
            items.append(("Peak P&L", peak_pnl_usd, "#10b981", False))
        if floor_pnl_usd is not None:
            items.append(("Locked Floor", floor_pnl_usd, "#f59e0b" if floor_pnl_usd >= 0 else "#ef4444", floor_pnl_usd < 0))
        items.append(("Gross P&L", pnl_usd, "#2563eb" if pnl_usd >= 0 else "#ef4444", pnl_usd < 0))
        if fees_usd is not None and fees_usd > 0:
            items.append(("Est. Fees", fees_usd, "#64748b", True))
        if net_after_fees is not None:
            items.append(("Net After Fees", net_after_fees, "#059669" if net_after_fees >= 0 else "#dc2626", net_after_fees < 0))

        max_mag = max([abs(v) for _, v, _, _ in items] + [1.0])
        rows_html = "".join(
            _render_html_bar_row(lbl, _fmt_money(-abs(val) if lbl == "Est. Fees" else val, signed=(lbl != "Est. Fees")), (abs(val) / max_mag) * 100.0, col, neg)
            for lbl, val, col, neg in items
        )
        badges: list[str] = []
        if peak_pnl_usd and peak_pnl_usd > 0 and pnl_usd is not None:
            cap_pct = round((pnl_usd / peak_pnl_usd) * 100.0, 1)
            badges.append(f'<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#e0f2fe;color:#0369a1;font-size:11px;font-weight:700;margin-right:6px;">Peak Capture: {cap_pct}%</span>')
        if fees_usd and pnl_usd and pnl_usd > 0:
            fee_pct = round((fees_usd / pnl_usd) * 100.0, 1)
            badges.append(f'<span style="display:inline-block;padding:3px 9px;border-radius:999px;background:#f1f5f9;color:#475569;font-size:11px;font-weight:700;">Fee Drag: {fee_pct}%</span>')
        title_str = "Trade P&L Lifecycle & Fee Impact" if category == "exit" else "Protection Floor & Profit Cushion"
        blocks.append(
            f'<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-top:6px;">'
            f'<div style="margin-bottom:12px;">'
            f'<span style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;">{title_str}</span>'
            f'<div style="margin-top:6px;">{"".join(badges)}</div>'
            f"</div>"
            f"{rows_html}"
            f"</div>"
        )

    # 4. Digest Crisp HTML Today vs Yesterday Infographic
    if category == "digest" and digest_stats is not None:
        t = digest_stats["today"]
        y = digest_stats["yesterday"]
        open_u = float(digest_stats.get("open_upnl") or 0.0)
        d_items = [
            ("Today Gross", float(t.get("gross_pnl_usd") or 0), "#3b82f6", float(t.get("gross_pnl_usd") or 0) < 0),
            ("Today Fees", float(t.get("fees_usd") or 0), "#f59e0b", True),
            ("Today Net", float(t.get("net_pnl_usd") or 0), "#10b981" if float(t.get("net_pnl_usd") or 0) >= 0 else "#ef4444", float(t.get("net_pnl_usd") or 0) < 0),
            ("Yesterday Net", float(y.get("net_pnl_usd") or 0), "#64748b", float(y.get("net_pnl_usd") or 0) < 0),
            ("Open Exposure", open_u, "#6366f1", open_u < 0),
        ]
        max_mag = max([abs(v) for _, v, _, _ in d_items] + [1.0])
        rows_html = "".join(
            _render_html_bar_row(lbl, _fmt_money(-abs(val) if "Fees" in lbl else val, signed=("Fees" not in lbl)), (abs(val) / max_mag) * 100.0, col, neg)
            for lbl, val, col, neg in d_items
        )
        blocks.append(
            f'<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-top:6px;">'
            f'<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:12px;">Today vs Yesterday Performance Breakdown</div>'
            f"{rows_html}"
            f"</div>"
        )

    if not blocks:
        return ""
    return f'<tr><td class="pad-section" style="padding:8px 20px;">{"".join(blocks)}</td></tr>'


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
    digest_stats: dict[str, Any] | None = None,
) -> tuple[str, str, str, list[tuple[str, bytes, str]]]:
    """Build (subject, plain_text, full_width_responsive_html, inline_charts) tailored to event_type."""
    now_ist = datetime.now(UTC).astimezone(IST).strftime("%d %b %Y, %I:%M:%S %p IST")
    category = _event_category(event_type)
    asset = _detect_asset(positions, title, subtitle, details)
    clean_spot = _resolve_spot_for_asset(asset, positions, spot_usd)
    accent, pill_bg, pill_fg = _EVENT_THEMES.get(event_type.upper(), ("#2563eb", "#dbeafe", "#1d4ed8"))
    net_after_fees = round(pnl_usd - fees_usd, 2) if (pnl_usd is not None and fees_usd is not None) else None
    pm = _compute_premium_and_spot_metrics(positions, clean_spot, asset=asset)
    exp = _classify_exposure(positions)
    subject = f"[Delta Research · {mode.upper()}] {event_type}: {title}"

    raw_details = dict(details or {})
    if category in {"entry", "protection_lock", "exit"} and positions:
        entry_key = "Entry Position Cost" if exp["direction"] == "LONG" else "Combined Entry Premium"
        exit_key = "Exit/Mark Position Value" if exp["direction"] == "LONG" else "Combined Exit/Mark Premium"
        if pm["entry_pts"] is not None and entry_key not in raw_details and "Combined Entry Premium" not in raw_details:
            raw_details[entry_key] = f"${pm['entry_usd']:,.2f} ({pm['entry_pts']:.2f} pts)"
        if pm["mark_pts"] is not None and category != "entry" and exit_key not in raw_details and "Combined Exit/Mark Premium" not in raw_details:
            raw_details[exit_key] = f"${pm['mark_usd']:,.2f} ({pm['mark_pts']:.2f} pts)"
        if pm["entry_spot_usd"] and pm["current_spot_usd"] and "Spot Trajectory" not in raw_details:
            raw_details["Spot Trajectory"] = f"${pm['entry_spot_usd']:,.2f} → ${pm['current_spot_usd']:,.2f} ({pm['spot_delta_pct']:+.2f}%)"

    kpi_items = _build_kpi_items(
        category=category,
        event_type=event_type,
        asset=asset,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        net_after_fees=net_after_fees,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=clean_spot,
        pm=pm,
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
        spot_usd=clean_spot,
        positions=positions,
        details=raw_details,
    )

    inline_charts: list[tuple[str, bytes, str]] = list(charts or [])
    if not inline_charts and category == "entry" and asset not in {"BTC & XAUT", "PORTFOLIO"}:
        png = render_payoff_chart(positions, clean_spot, asset=asset, floor_usd=floor_pnl_usd)
        if png:
            inline_charts.append(("chart_main", png, f"{asset} Payoff at Expiry vs Spot"))

    # Plain-text version
    text_lines = [
        f"Delta Research — {event_type} ({mode.upper()})",
        f"Time: {now_ist} | Account: {account_name}",
        title,
        subtitle,
        "",
    ]
    for k_lbl, k_val, _ in kpi_items:
        text_lines.append(f"{k_lbl}: {k_val}")
    for k, v in visible_details.items():
        text_lines.append(f"{k}: {v}")
    if ai.get("sections"):
        text_lines.append("")
        text_lines.append("AI Analysis:")
        for s_title, s_body in ai["sections"]:
            text_lines.append(f"- {s_title}: {s_body}")
    if ai.get("next_steps"):
        text_lines.append("Recommended Actions:")
        for st in ai["next_steps"]:
            text_lines.append(f"  * {st}")
    plain = "\n".join(text_lines)

    # Full-width desktop KPI grid (23% for 4 cards, 31.3% for 3/5/6 cards) -> stacks cleanly 2-col on mobile
    n_kpis = len(kpi_items)
    kpi_w = "23%" if n_kpis == 4 else ("31.3%" if n_kpis in (3, 6) else "18%")
    kpi_cards_html = "".join(
        f'<div class="kpi-card" style="display:inline-block;vertical-align:top;width:{kpi_w};min-width:130px;margin:4px 0.8%;box-sizing:border-box;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:11px 13px;text-align:left;">'
        f'<div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">{html.escape(k_lbl)}</div>'
        f'<div style="font-size:16px;font-weight:700;color:{k_col};margin-top:4px;word-break:break-word;">{html.escape(k_val)}</div>'
        f"</div>"
        for k_lbl, k_val, k_col in kpi_items
    )

    infographics_html = _render_infographic_html(
        category=category,
        asset=asset,
        pnl_usd=pnl_usd,
        fees_usd=fees_usd,
        net_after_fees=net_after_fees,
        peak_pnl_usd=peak_pnl_usd,
        floor_pnl_usd=floor_pnl_usd,
        spot_usd=clean_spot,
        pm=pm,
        positions=positions,
        digest_stats=digest_stats,
        charts=inline_charts,
        details=raw_details,
    )

    positions_html = ""
    if positions:
        if category == "exit":
            pos_heading = f"Closed Legs ({len(positions)})"
            px_label = "Exit/Mark"
            pnl_label = "Leg P&L"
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
            mark_px = p.get("mark_price") if p.get("mark_price") is not None else p.get("exit_price")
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
            if entry_spot and spot_usd and category != "entry":
                meta_parts.append(f"Spot ${float(entry_spot):,.0f} → ${spot_usd:,.0f}")
            elif entry_spot:
                meta_parts.append(f"Entry Spot ${float(entry_spot):,.0f}")
            if exp_rem and category != "exit":
                meta_parts.append(f"Exp {exp_rem}")

            pos_cards.append(
                f'<table width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid #e2e8f0;background:#ffffff;">'
                f"<tr>"
                f'<td style="padding:10px 14px;vertical-align:top;">'
                f'<div style="font-size:13px;font-weight:700;color:#0f172a;word-break:break-word;">'
                f"{sym}"
                f'<span style="display:inline-block;margin-left:6px;padding:2px 6px;border-radius:4px;background:{side_bg};color:{side_col};font-size:10px;font-weight:700;">{side}</span>'
                f"</div>"
                f'<div style="font-size:12px;color:#475569;margin-top:4px;line-height:1.4;">{html.escape(" · ".join(meta_parts))}</div>'
                f"</td>"
                f'<td align="right" style="padding:10px 14px;vertical-align:middle;white-space:nowrap;">'
                f'<div style="font-size:10px;color:#64748b;text-transform:uppercase;">{pnl_label}</div>'
                f'<div style="font-size:14px;font-weight:700;color:{upnl_col};margin-top:2px;">{_fmt_money(upnl_val, signed=True)}</div>'
                f"</td>"
                f"</tr>"
                f"</table>"
            )
        positions_html = (
            f'<tr><td class="pad-section" style="padding:10px 20px;">'
            f'<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;margin-bottom:8px;">{pos_heading}</div>'
            f'<div style="border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">{"".join(pos_cards)}</div>'
            f"</td></tr>"
        )

    detail_rows_html = "".join(
        f"<tr>"
        f'<td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:12px;width:32%;vertical-align:top;">{html.escape(str(k))}</td>'
        f'<td style="padding:9px 14px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-size:12px;font-weight:600;word-break:break-word;">{html.escape(str(v))}</td>'
        f"</tr>"
        for k, v in visible_details.items()
    )
    details_section_title = {
        "exit": "Exit & Realization Details",
        "protection_lock": "Protection Configuration",
        "incident": "Incident Telemetry",
        "digest": "Account & Daily Summary",
        "test": "SMTP Configuration",
    }.get(category, "Execution & Risk Parameters")

    pnl_matrix_html = ""
    matrix_rows = ai.get("pnl_matrix") or []
    if matrix_rows and category == "entry":
        m_rows_html = "".join(
            f"<tr>"
            f'<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:600;color:#0f172a;">{html.escape(str(mr["label"]))} (${mr["spot_usd"]:,.0f})</td>'
            f'<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;color:{"#10b981" if mr["now_pnl"] >= 0 else "#ef4444"};">{_fmt_money(mr["now_pnl"], signed=True)}</td>'
            f'<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;color:{"#10b981" if mr["mid_pnl"] >= 0 else "#ef4444"};">{_fmt_money(mr["mid_pnl"], signed=True)}</td>'
            f'<td style="padding:7px 10px;border-bottom:1px solid #e2e8f0;font-size:12px;font-weight:700;text-align:right;color:{"#10b981" if mr["expiry_pnl"] >= 0 else "#ef4444"};">{_fmt_money(mr["expiry_pnl"], signed=True)}</td>'
            f"</tr>"
            for mr in matrix_rows
        )
        pnl_matrix_html = (
            f'<div style="margin:10px 0;">'
            f'<div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:#475569;margin-bottom:6px;">Estimated P&amp;L vs. {asset} Spot &amp; Time Decay</div>'
            f'<table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;border-collapse:collapse;">'
            f'<tr style="background:#f1f5f9;"><th align="left" style="padding:7px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">{asset} Spot</th>'
            f'<th align="right" style="padding:7px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">Now</th>'
            f'<th align="right" style="padding:7px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">Mid</th>'
            f'<th align="right" style="padding:7px 10px;font-size:11px;color:#475569;border-bottom:1px solid #e2e8f0;">Expiry</th></tr>'
            f"{m_rows_html}</table></div>"
        )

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
            "digest": "AI Portfolio Digest",
        }.get(category, f"AI {asset} Market & Risk Brief")

        sec_blocks = []
        for idx, (s_title, s_body) in enumerate(ai["sections"]):
            sec_blocks.append(
                f'<div style="font-size:13px;color:#0f172a;line-height:1.55;margin-bottom:8px;">'
                f"<strong>{html.escape(str(s_title))}:</strong> {html.escape(str(s_body))}</div>"
            )
            if idx == 1 and pnl_matrix_html:
                sec_blocks.append(pnl_matrix_html)

        next_steps_html = "".join(
            f'<li style="margin:4px 0;color:#1e293b;font-size:13px;line-height:1.5;">{html.escape(str(step))}</li>'
            for step in (ai.get("next_steps") or [])
        )
        subtle_model = html.escape(str(ai.get("model_short") or "Quantitative Risk Engine"))
        ai_html = f"""
        <tr>
          <td class="pad-section" style="padding:10px 20px 18px 20px;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #cbd5e1;border-left:4px solid {accent};border-radius:10px;">
              <tr>
                <td style="padding:14px 18px;">
                  <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:10px;">
                    <tr>
                      <td style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:{pill_fg};">
                        {html.escape(ai_heading)}
                      </td>
                      <td align="right">
                        <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:{conf_bg};color:{conf_fg};font-size:10px;font-weight:700;white-space:nowrap;">
                          {conf_pct}% {html.escape(str(conf_label).upper())}
                        </span>
                      </td>
                    </tr>
                  </table>
                  {"".join(sec_blocks)}
                  {f'<div style="font-size:12px;font-weight:700;color:#0f172a;margin-top:8px;">Recommended Actions:</div><ul style="margin:6px 0 0 18px;padding:0;">{next_steps_html}</ul>' if next_steps_html else ''}
                  <div style="font-size:11px;color:#94a3b8;margin-top:10px;text-align:right;">AI analysis · {subtle_model}</div>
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
    .outer-pad {{ padding: 6px !important; }}
    .pad-section {{ padding-left: 14px !important; padding-right: 14px !important; }}
    .kpi-card {{ width: 47% !important; min-width: 120px !important; }}
    .split-card {{ width: 98% !important; min-width: 0 !important; }}
    .hdr-title {{ font-size: 16px !important; }}
  }}
  @media only screen and (max-width: 380px) {{
    .kpi-card {{ width: 98% !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:10px;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;-webkit-text-size-adjust:100%;" class="outer-pad">
<table width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:100%;margin:0;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;box-shadow:0 4px 18px rgba(15,23,42,0.06);">
  <tr>
    <td class="pad-section" style="background:linear-gradient(135deg,#0f172a 0%,#1e293b 100%);padding:18px 20px;color:#ffffff;">
      <table width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td>
            <div class="hdr-title" style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">&#9650; Delta Research Terminal</div>
            <div style="font-size:12px;color:#94a3b8;margin-top:3px;">{html.escape(account_name)} · {html.escape(mode.upper())}</div>
          </td>
          <td align="right" style="vertical-align:middle;">
            <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:{pill_bg};color:{pill_fg};font-size:10px;font-weight:700;letter-spacing:0.05em;white-space:nowrap;">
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
  {infographics_html}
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
    spot_usd = _resolve_spot_for_asset(asset, positions, spot_usd)
    if spot_usd is None and category != "test":
        try:
            if asset in {"XAUT", "XAUUSD"}:
                spot_usd = await public_xaut_spot()
            elif asset == "BTC":
                spot_usd = await public_btc_spot()
            else:
                btc_sp, xaut_sp = await asyncio.gather(public_btc_spot(), public_xaut_spot())
                spot_usd = btc_sp
                details = dict(details or {})
                if btc_sp and xaut_sp:
                    details.setdefault("_spot_label", "BTC / XAUT Spot")
                    details.setdefault("_spot_summary", f"${btc_sp:,.0f} / ${xaut_sp:,.0f}")
                    details.setdefault("Market Spots", f"BTC ${btc_sp:,.2f} · XAUT ${xaut_sp:,.2f}")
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
    """Send a deep, infographic-enriched AI account digest covering active trades, today vs yesterday, and market outlook."""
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
    btc_spot_usd = overview.get("btc_spot_usd")
    xaut_spot_usd = overview.get("xaut_spot_usd")
    if btc_spot_usd is None:
        try:
            btc_spot_usd = await public_btc_spot()
        except (httpx.HTTPError, ValueError, TypeError):
            btc_spot_usd = None
    if xaut_spot_usd is None:
        try:
            xaut_spot_usd = await public_xaut_spot()
        except (httpx.HTTPError, ValueError, TypeError):
            xaut_spot_usd = None
    asset = _detect_asset(positions)
    spot_usd = xaut_spot_usd if asset in {"XAUT", "XAUUSD"} else btc_spot_usd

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

    api_key, model_pref = resolve_user_nim_credentials(account) if account is not None else (None, "")
    if not api_key:
        api_key, _ = load_operator_nim()
    ai_analysis: dict[str, Any] | None = None
    if api_key:
        digest_ctx = {
            "timestamp_ist": now_ist.isoformat(),
            "asset": asset,
            "wallet_balance_usd": round(wallet_usd, 2),
            "available_balance_usd": round(avail_usd, 2),
            "btc_spot_usd": btc_spot_usd,
            "xaut_spot_usd": xaut_spot_usd,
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
                    "source": "AI Analysis",
                    "model_short": _short_model_name(used_model),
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
            "model_short": _short_model_name(model_pref),
            "confidence_pct": 74 if t_stats["net_pnl_usd"] >= 0 else 58,
            "confidence_label": "Healthy" if t_stats["net_pnl_usd"] >= 0 else "Watch",
            "sections": [
                (
                    "Today vs Yesterday Performance",
                    (
                        f"Today ({today_ist}) Net P&L is {_fmt_money(t_stats['net_pnl_usd'], signed=True)} across {t_stats['trades_count']} trade(s) "
                        f"with ${t_stats['fees_usd']:.2f} fees, vs Yesterday ({yesterday_ist}) {_fmt_money(y_stats['net_pnl_usd'], signed=True)} "
                        f"across {y_stats['trades_count']} trade(s) (${y_stats['fees_usd']:.2f} fees). Wallet balance: ${wallet_usd:,.2f} (Available ${avail_usd:,.2f})."
                    ),
                ),
                (
                    "Portfolio Market & Exposure Outlook",
                    f"{len(positions)} active position(s) open at {_fmt_money(open_upnl, signed=True)} "
                    f"(BTC {'$' + f'{btc_spot_usd:,.2f}' if btc_spot_usd else '—'} · XAUT {'$' + f'{xaut_spot_usd:,.2f}' if xaut_spot_usd else '—'})."
                    if positions
                    else f"No open exposure currently (BTC {'$' + f'{btc_spot_usd:,.2f}' if btc_spot_usd else '—'} · XAUT {'$' + f'{xaut_spot_usd:,.2f}' if xaut_spot_usd else '—'}).",
                ),
            ],
            "next_steps": [
                f"Compare today's fee drag (${t_stats['fees_usd']:.2f}) against gross P&L ({_fmt_money(t_stats['gross_pnl_usd'], signed=True)}).",
                "Verify Portfolio Balance Protection & Trailing SL parameters before the next IST session.",
            ],
        }

    spot_k_lbl = "BTC / XAUT Spot" if (btc_spot_usd and xaut_spot_usd) else f"{asset} Spot"
    spot_k_val = (
        f"${btc_spot_usd:,.0f} / ${xaut_spot_usd:,.0f}"
        if (btc_spot_usd and xaut_spot_usd)
        else (f"${spot_usd:,.2f}" if spot_usd else "—")
    )
    details = {
        "_today_net": _fmt_money(t_stats["net_pnl_usd"], signed=True),
        "_yest_net": _fmt_money(y_stats["net_pnl_usd"], signed=True),
        "_spot_label": spot_k_lbl,
        "_spot_summary": spot_k_val,
        "Wallet Balance": f"${wallet_usd:,.2f} (Available ${avail_usd:,.2f})",
        "Market Spots": f"BTC ${btc_spot_usd:,.2f} · XAUT ${xaut_spot_usd:,.2f}" if (btc_spot_usd and xaut_spot_usd) else (f"{asset} ${spot_usd:,.2f}" if spot_usd else "—"),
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
        digest_stats={"today": t_stats, "yesterday": y_stats, "open_upnl": open_upnl},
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
