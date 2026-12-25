import asyncio
import logging
import re
import time as time_mod
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta, timezone
from json import dumps, loads
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.integrations.delta_exchange.client import (
    DeltaClient,
    public_btc_option_tickers,
    public_btc_spot,
    public_l2_orderbook,
    public_option_tickers,
    public_xaut_spot,
    streamed_leg_tickers,
)
from app.integrations.delta_exchange.ws_feed import subscribe_market_symbols
from app.models.algo_models import AlgoTradeCycle
from app.models.portfolio_models import ActiveTradeSnapshot, PortfolioDailySnapshot
from app.models.user_models import AuditEvent
from app.services.delta_credentials import resolve_user_delta_credentials
from app.services.email_notifications import fire_action_email
from app.services.finance_math import (
    DEFAULT_FUTURES_TAKER_FEE_RATE,
    DEFAULT_OPTION_TAKER_FEE_RATE,
    GST_ON_FEES,
    INR_PER_USD,
    book_exit_price,
    option_fee_per_btc,
)
from app.services.finance_math import (
    is_option as _is_option,
)
from app.services.finance_math import (
    mark_pnl as _mark_pnl,
)
from app.services.finance_math import (
    num as _num,
)
from app.services.finance_math import (
    option_exit_price as _option_exit_price,
)
from app.services.finance_math import (
    to_usd as _to_usd,
)
from app.services.trading_permissions import CLOSE_ONLY, READ_ONLY, permission_for

logger = logging.getLogger(__name__)
IST = timezone(timedelta(hours=5, minutes=30), "IST")
_PROTECTION_LOCKS: dict[int, asyncio.Lock] = {}


def _parse_iso_dt(value) -> datetime | None:
    if not value:
        return None
    if isinstance(value, (int, float)):
        secs = value / 1_000_000 if value > 1e14 else value / 1_000 if value > 1e11 else value
        return datetime.fromtimestamp(secs, UTC)
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    except ValueError:
        return None


def _parse_symbol_expiry(symbol: str | None) -> date | None:
    if not symbol:
        return None
    parts = symbol.split("-")
    if len(parts) < 4 or len(parts[3]) != 6 or not parts[3].isdigit():
        return None
    try:
        return datetime.strptime(parts[3], "%d%m%y").date()
    except ValueError:
        return None


def _symbol_settlement_utc(symbol: str | None) -> time:
    """Delta Exchange daily/weekly settlement clock: 16:00 UTC (21:30 IST) for XAUT, 12:00 UTC (17:30 IST) for BTC."""
    parts = (symbol or "").upper().split("-")
    if len(parts) >= 2 and parts[1] == "XAUT":
        return time(16, 0)
    return time(12, 0)


async def _option_tickers_for_positions(positions_raw: list[dict]) -> list[dict]:
    """Quotes for the open positions: from the live stream when every leg is fresh there, else the full chain."""
    by_asset: dict[str, list[str]] = {}
    for p in positions_raw:
        symbol = str(p.get("product_symbol") or (p.get("product") or {}).get("symbol") or "").upper()
        if _num(p.get("size")) != 0:
            by_asset.setdefault("XAUT" if "-XAUT-" in symbol else "BTC", []).append(symbol)

    async def read(asset: str, symbols: list[str]) -> list[dict]:
        return streamed_leg_tickers(asset, tuple(symbols)) or await public_option_tickers(asset)

    chains = await asyncio.gather(*(read(asset, symbols) for asset, symbols in by_asset.items()))
    return [row for chain in chains for row in chain]


def owner_key_for(account) -> str:
    return f"user:{account.id}" if account is not None else "operator"


def require_delta_client(account) -> DeltaClient:
    creds = resolve_user_delta_credentials(account)
    if creds is None:
        raise HTTPException(
            400,
            "Connect your Delta Exchange India API key & secret in API Keys to view and manage live portfolio data.",
        )
    return DeltaClient(*creds, permission=permission_for(account))


def _snapshot_position_pnl(position):
    stored = _num(position.get("unrealized_pnl_usd"))
    symbol = position.get("symbol") or ""
    if position.get("side") != "short" or not _is_option(position.get("contract_type"), symbol):
        return stored

    # Older snapshots stored absolute size and omitted the product multiplier.
    contract_value = _num(position.get("contract_value"), 0.001 if symbol.startswith(("C-BTC-", "P-BTC-")) else 0)
    entry = position.get("entry_price")
    mark = position.get("mark_price")
    size = abs(_num(position.get("size")))
    if entry in (None, "") or mark in (None, "") or not contract_value or not size:
        return stored
    return _to_usd(
        _mark_pnl(_num(entry), _num(mark), -size, contract_value),
        position.get("settlement_asset") or "USD",
    )


def _enrich_positions(positions: list[dict], ticker_by_symbol: dict[str, dict]) -> list[dict]:
    now_utc = datetime.now(UTC)
    enriched = []
    for pos in positions:
        size = _num(pos.get("size"))
        if size == 0:
            continue
        product = pos.get("product") or {}
        symbol = pos.get("product_symbol") or product.get("symbol") or ""
        ticker = ticker_by_symbol.get(symbol, {})
        greeks = ticker.get("greeks") or pos.get("greeks") or {}
        entry_px = _num(pos.get("entry_price"))
        mark_px = _num(ticker.get("mark_price") or pos.get("mark_price") or entry_px)
        exit_px = _option_exit_price(size, mark_px, ticker.get("quotes"))
        contract_type = product.get("contract_type") or ticker.get("contract_type") or "options"
        contract_val = _num(product.get("contract_value") or pos.get("contract_value") or ticker.get("contract_value"), 0.001)
        asset = (product.get("settling_asset") or {}).get("symbol") or "USD"
        raw_upnl = pos.get("unrealized_pnl")
        if raw_upnl in (None, "") or _is_option(contract_type, symbol):
            unrealized = _to_usd(_mark_pnl(entry_px, exit_px, size, contract_val), asset)
        else:
            unrealized = _to_usd(_num(raw_upnl), asset)
        exp_date = _parse_symbol_expiry(symbol)
        expiry_utc = datetime.combine(exp_date, _symbol_settlement_utc(symbol), UTC) if exp_date else None
        mins_left = int((expiry_utc - now_utc).total_seconds() // 60) if expiry_utc else None
        if mins_left is None:
            exp_rem = None
        elif mins_left <= 0:
            exp_rem = "Expired"
        elif mins_left < 60:
            exp_rem = f"{mins_left}m"
        elif mins_left < 1440:
            exp_rem = f"{mins_left // 60}h {mins_left % 60}m"
        else:
            exp_rem = f"{mins_left // 1440}d {(mins_left % 1440) // 60}h"
        enriched.append(
            {
                "product_id": pos.get("product_id") or product.get("id") or ticker.get("product_id"),
                "symbol": symbol,
                "contract_type": contract_type,
                "side": "long" if size > 0 else "short",
                "size": int(size) if float(size).is_integer() else size,
                "abs_size": abs(int(size)) if float(size).is_integer() else abs(size),
                "entry_price": round(entry_px, 4),
                "mark_price": round(mark_px, 4),
                "exit_price": round(exit_px, 4),  # realizable close price (bid/ask) used for unrealized P&L
                "spot_price": _num(ticker.get("spot_price")) or None,
                "unrealized_pnl_usd": round(unrealized, 4),
                "realized_pnl_usd": round(_num(pos.get("realized_pnl")), 4),
                "margin_usd": round(_num(pos.get("margin")), 4),
                "liquidation_price": _num(pos.get("liquidation_price")) or None,
                "contract_value": contract_val,
                "taker_fee_rate": _num(product.get("taker_commission_rate")) or None,
                "settlement_asset": asset,
                "expiry_date": exp_date.isoformat() if exp_date else None,
                "minutes_to_expiry": mins_left,
                "expiry_remaining": exp_rem,
                "entry_time_utc": None,
                "entry_time_ist": None,
                "entry_spot_usd": None,
                "greeks": {
                    "delta": round(_num(greeks.get("delta")) * size * contract_val, 6),
                    "gamma": round(_num(greeks.get("gamma")) * size * contract_val, 6),
                    "theta": round(_num(greeks.get("theta")) * size * contract_val, 4),
                    "vega": round(_num(greeks.get("vega")) * size * contract_val, 4),
                }
                if greeks
                else None,
            }
        )
    return enriched


def _order_to_trade_row(order: dict) -> dict | None:
    md = order.get("meta_data") or {}
    product = order.get("product") or {}
    avg_px = order.get("average_fill_price")
    has_cashflow = "cashflow" in md and md["cashflow"] is not None
    has_pnl = ("pnl" in md and md["pnl"] is not None) or ("net_pnl" in md and md["net_pnl"] is not None)
    state = str(order.get("state") or "").lower()
    if state in ("cancelled", "rejected") and avg_px is None and not has_cashflow and not has_pnl:
        return None
    dt = _parse_iso_dt(order.get("created_at"))
    gross = _num(md.get("pnl"))
    net = _num(md.get("net_pnl"), gross)
    fees = round(gross - net, 4) if ("net_pnl" in md and "pnl" in md) else round(_num(order.get("paid_commission") or order.get("commission")), 4)
    return {
        "id": order.get("id"),
        "time_ist": dt.astimezone(IST).isoformat() if dt else str(order.get("created_at") or ""),
        "date_ist": dt.astimezone(IST).date().isoformat() if dt else None,
        "symbol": str(order.get("product_symbol") or product.get("symbol") or ""),
        "contract_type": str(product.get("contract_type") or order.get("contract_type") or "options"),
        "side": str(order.get("side") or "").lower(),
        "order_type": str(md.get("order_type") or order.get("order_type") or ""),
        "stop_order_type": order.get("stop_order_type"),
        "stop_price": _num(order.get("stop_price")) if order.get("stop_price") is not None else None,
        "filled": _num(avg_px) > 0 or state == "filled",
        "size": order.get("size"),
        "fill_price": round(_num(avg_px or order.get("limit_price")), 4),
        "cashflow_usd": round(_num(md.get("cashflow")), 4),
        "gross_pnl_usd": round(gross, 4),
        "fees_usd": round(abs(fees) if fees >= 0 else fees, 4),
        "net_pnl_usd": round(net, 4),
        "source": str(md.get("source") or "manual"),
    }


def _reconcile_daily_ledger(txs: list[dict], orders: list[dict], fills: list[dict]) -> tuple[list[dict], dict]:
    """Build day-wise balance & realized trade ledger from Delta wallet transactions + order history."""
    tx_by_day: dict[str, dict] = defaultdict(
        lambda: {
            "opening_balance_usd": 0.0,
            "closing_balance_usd": None,
            "deposits_usd": 0.0,
            "withdrawals_usd": 0.0,
            "trading_cashflow_usd": 0.0,
            "settlements_usd": 0.0,
            "commissions_usd": 0.0,
            "other_fees_usd": 0.0,
            "referral_bonus_usd": 0.0,
        }
    )
    total_deposits = total_withdrawals = total_cashflow = total_settlements = total_commissions = total_other_fees = total_referral = 0.0
    sorted_txs = sorted(txs, key=lambda x: str(x.get("created_at") or ""))
    for tx in sorted_txs:
        if str(tx.get("asset_symbol") or "USD").upper() != "USD":
            continue
        dt = _parse_iso_dt(tx.get("created_at"))
        if not dt:
            continue
        dkey = dt.astimezone(IST).date().isoformat()
        tt = str(tx.get("transaction_type") or "")
        amt = _num(tx.get("amount"))
        bal = _num(tx.get("balance"), None)  # type: ignore[arg-type]
        slot = tx_by_day[dkey]
        if bal is not None:
            slot["closing_balance_usd"] = round(bal, 4)
        if tt in ("deposit", "withdrawal", "withdraw", "payout"):
            if amt >= 0 and tt == "deposit":
                slot["deposits_usd"] += amt
                total_deposits += amt
            else:
                w = abs(amt)
                slot["withdrawals_usd"] += w
                total_withdrawals += w
        elif tt == "cashflow":
            slot["trading_cashflow_usd"] += amt
            total_cashflow += amt
        elif tt == "settlement":
            slot["settlements_usd"] += amt
            total_settlements += amt
        elif tt == "commission":
            slot["commissions_usd"] += abs(amt)
            total_commissions += abs(amt)
        elif tt in ("liquidation_fee", "funding"):
            slot["other_fees_usd"] += abs(amt)
            total_other_fees += abs(amt)
        elif tt == "referral_bonus":
            slot["referral_bonus_usd"] += amt
            total_referral += amt

    trades_by_day: dict[str, list[dict]] = defaultdict(list)
    contract_map: dict[str, dict] = defaultdict(lambda: {"trades": 0, "gross_pnl_usd": 0.0, "fees_usd": 0.0, "net_pnl_usd": 0.0})
    if orders:
        for o in orders:
            row = _order_to_trade_row(o)
            if not row or not row["date_ist"]:
                continue
            trades_by_day[row["date_ist"]].append(row)
            c = contract_map[row["contract_type"]]
            c["trades"] += 1
            c["gross_pnl_usd"] += row["gross_pnl_usd"]
            c["fees_usd"] += row["fees_usd"]
            c["net_pnl_usd"] += row["net_pnl_usd"]
    else:
        # Fallback for mocked unit tests without order_history
        for f in fills:
            dt = _parse_iso_dt(f.get("created_at"))
            if not dt:
                continue
            dkey = dt.astimezone(IST).date().isoformat()
            meta = f.get("meta_data") or {}
            gross = _num(meta.get("pnl") or meta.get("realized_pnl") or f.get("realized_pnl"))
            fee = _num(f.get("commission"))
            net = gross - fee
            prod = f.get("product") or {}
            ctype = str(prod.get("contract_type") or f.get("contract_type") or "options")
            row = {
                "id": f.get("id"),
                "time_ist": dt.astimezone(IST).isoformat(),
                "date_ist": dkey,
                "symbol": str(f.get("product_symbol") or prod.get("symbol") or ""),
                "contract_type": ctype,
                "side": str(f.get("side") or "").lower(),
                "order_type": str(f.get("role") or "fill"),
                "size": f.get("size"),
                "fill_price": _num(f.get("price")),
                "cashflow_usd": 0.0,
                "gross_pnl_usd": round(gross, 4),
                "fees_usd": round(fee, 4),
                "net_pnl_usd": round(net, 4),
                "source": "fill",
            }
            trades_by_day[dkey].append(row)
            c = contract_map[ctype]
            c["trades"] += 1
            c["gross_pnl_usd"] += gross
            c["fees_usd"] += fee
            c["net_pnl_usd"] += net

    all_days = sorted(set(tx_by_day) | set(trades_by_day))
    daily_rows: list[dict] = []
    running_bal = 0.0
    cum_realized_net = 0.0
    total_gross_orders = total_net_orders = 0.0
    total_wins = total_losses = 0
    gross_win = gross_loss = 0.0
    best_trade = worst_trade = None
    peak_cum = max_dd = 0.0

    for dkey in all_days:
        tx_slot = tx_by_day[dkey]
        day_trades = sorted(trades_by_day.get(dkey, []), key=lambda t: t["time_ist"])
        opening_bal = round(running_bal, 2)
        closing_bal = (
            round(tx_slot["closing_balance_usd"], 2)
            if tx_slot["closing_balance_usd"] is not None
            else opening_bal
        )
        running_bal = closing_bal

        day_gross = sum(t["gross_pnl_usd"] for t in day_trades)
        day_net = sum(t["net_pnl_usd"] for t in day_trades)
        day_fees = tx_slot["commissions_usd"] + tx_slot["other_fees_usd"]
        if not txs and day_trades:
            day_fees = sum(t["fees_usd"] for t in day_trades)

        day_wins = day_losses = 0
        for t in day_trades:
            if t["gross_pnl_usd"] != 0:
                if t["net_pnl_usd"] > 0:
                    day_wins += 1
                    total_wins += 1
                    gross_win += t["net_pnl_usd"]
                elif t["net_pnl_usd"] < 0:
                    day_losses += 1
                    total_losses += 1
                    gross_loss += abs(t["net_pnl_usd"])
                best_trade = t["net_pnl_usd"] if best_trade is None else max(best_trade, t["net_pnl_usd"])
                worst_trade = t["net_pnl_usd"] if worst_trade is None else min(worst_trade, t["net_pnl_usd"])

        total_gross_orders += day_gross
        total_net_orders += day_net
        cum_realized_net += day_net
        peak_cum = max(peak_cum, cum_realized_net)
        dd = peak_cum - cum_realized_net
        max_dd = max(max_dd, dd)

        # Balance delta excluding external deposits/withdrawals
        net_transfers = tx_slot["deposits_usd"] - tx_slot["withdrawals_usd"]
        balance_change_ex_dep = round(closing_bal - opening_bal - net_transfers, 2)

        daily_rows.append(
            {
                "date": dkey,
                "opening_balance_usd": opening_bal,
                "closing_balance_usd": closing_bal,
                "deposits_usd": round(tx_slot["deposits_usd"], 2),
                "withdrawals_usd": round(tx_slot["withdrawals_usd"], 2),
                "trading_cashflow_usd": round(tx_slot["trading_cashflow_usd"], 2),
                "settlements_usd": round(tx_slot["settlements_usd"], 2),
                "gross_pnl_usd": round(day_gross, 2),
                "fees_usd": round(day_fees, 2),
                "net_pnl_usd": round(day_net, 2),
                "balance_change_ex_deposits_usd": balance_change_ex_dep,
                "cumulative_net_pnl_usd": round(cum_realized_net, 2),
                "drawdown_usd": round(-dd, 2),
                "trade_count": len(day_trades),
                "wins": day_wins,
                "losses": day_losses,
                "trades": day_trades,
            }
        )

    ledger_gross = total_cashflow + total_settlements if txs else total_gross_orders
    all_fees = total_commissions + total_other_fees
    summary_stats = {
        "total_deposits_usd": round(total_deposits, 2),
        "total_withdrawals_usd": round(total_withdrawals, 2),
        "total_referral_usd": round(total_referral, 2),
        "gross_realized_pnl_usd": round(ledger_gross if txs else total_gross_orders, 2),
        "orders_realized_gross_usd": round(total_gross_orders, 2),
        "total_commissions_usd": round(total_commissions or sum(r["fees_usd"] for r in daily_rows), 2),
        "total_other_fees_usd": round(total_other_fees, 2),
        "total_fees_usd": round(all_fees or sum(r["fees_usd"] for r in daily_rows), 2),
        "net_realized_pnl_usd": round((ledger_gross - all_fees) if txs else total_net_orders, 2),
        "max_drawdown_usd": round(max_dd, 2),
        "wins": total_wins,
        "losses": total_losses,
        "win_rate_pct": round((total_wins / (total_wins + total_losses)) * 100, 1) if (total_wins + total_losses) else None,
        "profit_factor": round(gross_win / gross_loss, 2) if gross_loss > 0 else None,
        "best_trade_pnl_usd": round(best_trade, 2) if best_trade is not None else None,
        "worst_trade_pnl_usd": round(worst_trade, 2) if worst_trade is not None else None,
        "by_contract_type": [
            {
                "contract_type": k,
                "trades": v["trades"],
                "gross_pnl_usd": round(v["gross_pnl_usd"], 2),
                "fees_usd": round(v["fees_usd"], 2),
                "net_pnl_usd": round(v["net_pnl_usd"], 2),
            }
            for k, v in contract_map.items()
        ],
    }
    return daily_rows, summary_stats


async def _persist_daily_snapshots(db, owner_key: str, user_id: int | None, daily_rows: list[dict]) -> None:
    if db is None or not daily_rows:
        return
    for row in daily_rows:
        stmt = pg_insert(PortfolioDailySnapshot).values(
            owner_key=owner_key,
            user_id=user_id,
            snapshot_date=date.fromisoformat(row["date"]),
            opening_balance_usd=row["opening_balance_usd"],
            closing_balance_usd=row["closing_balance_usd"],
            deposits_usd=row["deposits_usd"],
            trading_cashflow_usd=row["trading_cashflow_usd"],
            settlements_usd=row["settlements_usd"],
            gross_realized_pnl_usd=row["gross_pnl_usd"],
            fees_usd=row["fees_usd"],
            net_realized_pnl_usd=row["net_pnl_usd"],
            trade_count=row["trade_count"],
            wins=row["wins"],
            losses=row["losses"],
            trades_json=dumps(row["trades"]),
        )
        stmt = stmt.on_conflict_do_update(
            constraint="uq_portfolio_daily_owner_date",
            set_={
                "opening_balance_usd": row["opening_balance_usd"],
                "closing_balance_usd": row["closing_balance_usd"],
                "deposits_usd": row["deposits_usd"],
                "trading_cashflow_usd": row["trading_cashflow_usd"],
                "settlements_usd": row["settlements_usd"],
                "gross_realized_pnl_usd": row["gross_pnl_usd"],
                "fees_usd": row["fees_usd"],
                "net_realized_pnl_usd": row["net_pnl_usd"],
                "trade_count": row["trade_count"],
                "wins": row["wins"],
                "losses": row["losses"],
                "trades_json": dumps(row["trades"]),
            },
        )
        await db.execute(stmt)


def _snapshot_net_equity_usd(total_balance_usd: float, pos_list: list[dict], fallback_upnl: float) -> float:
    """Compute true account equity by deducting short-option premium credit / adding long-option mark value."""
    if not pos_list:
        return round(total_balance_usd + fallback_upnl, 2)
    option_mtm = 0.0
    futures_upnl = 0.0
    for p in pos_list:
        if _is_option(p.get("contract_type"), p.get("symbol")):
            qty = abs(_num(p.get("size"))) * _num(p.get("contract_value"), 0.001)
            mark_px = _num(p.get("mark_price") or p.get("entry_price"))
            side_str = str(p.get("side") or "").lower()
            is_long = side_str in ("long", "buy") if side_str else (_num(p.get("size")) > 0)
            option_mtm += (qty * mark_px) if is_long else -(qty * mark_px)
        else:
            futures_upnl += _snapshot_position_pnl(p)
    return round(total_balance_usd + option_mtm + futures_upnl, 2)


_POS_ENTRY_META_CACHE: dict[tuple[str, str, float, float], dict] = {}


async def _attach_position_entry_meta(db, account, positions: list[dict], client: DeltaClient | None = None) -> None:
    """Populate entry_time_utc, entry_time_ist, and entry_spot_usd for open positions (cached)."""
    if not positions:
        return
    ok = owner_key_for(account)
    missing: list[dict] = []
    for p in positions:
        ckey = (ok, str(p.get("symbol") or ""), float(p.get("size") or 0), float(p.get("entry_price") or 0))
        cached = _POS_ENTRY_META_CACHE.get(ckey)
        if cached is not None:
            p.update(cached)
        else:
            missing.append(p)
    if not missing:
        return

    algo_by_sym: dict[str, tuple[datetime | None, float | None]] = {}
    if db is not None:
        try:
            from app.models.algo_models import AlgoTradeCycle

            cycles = (
                await db.scalars(
                    select(AlgoTradeCycle)
                    .where(AlgoTradeCycle.owner_key == ok, AlgoTradeCycle.status == "open")
                    .order_by(AlgoTradeCycle.entry_time_utc.desc())
                )
            ).all()
            for c in cycles:
                if c.call_symbol and c.call_symbol not in algo_by_sym:
                    algo_by_sym[c.call_symbol] = (c.entry_time_utc, c.entry_spot_usd)
                if c.put_symbol and c.put_symbol not in algo_by_sym:
                    algo_by_sym[c.put_symbol] = (c.entry_time_utc, c.entry_spot_usd)
        except (ValueError, TypeError, KeyError, RuntimeError) as exc:
            logger.debug("Algo cycle entry meta lookup skipped: %s", exc)

    fills_by_sym: dict[str, datetime] = {}
    if client is not None and any(p.get("symbol") not in algo_by_sym for p in missing):
        try:
            fills_raw = await client.all_recent_fills(max_pages=2)
            for f in fills_raw:
                prod = f.get("product") or {}
                fsym = str(f.get("product_symbol") or prod.get("symbol") or "")
                dt = _parse_iso_dt(f.get("created_at"))
                if fsym and dt is not None and fsym not in fills_by_sym:
                    fills_by_sym[fsym] = dt
        except (HTTPException, ValueError, TypeError, KeyError, OSError) as exc:
            logger.debug("Fills entry time lookup skipped: %s", exc)

    for p in missing:
        sym = str(p.get("symbol") or "")
        entry_dt, entry_spot = algo_by_sym.get(sym, (None, None))
        if entry_dt is None:
            entry_dt = fills_by_sym.get(sym)
        if entry_dt is not None and entry_spot is None and db is not None and "XAUT" not in sym.upper() and "XAUUSD" not in sym.upper():
            try:
                dt_utc = entry_dt if entry_dt.tzinfo else entry_dt.replace(tzinfo=UTC)
                snap = await db.scalar(
                    select(ActiveTradeSnapshot)
                    .where(
                        ActiveTradeSnapshot.owner_key == ok,
                        ActiveTradeSnapshot.sampled_at >= dt_utc - timedelta(minutes=2),
                    )
                    .order_by(ActiveTradeSnapshot.sampled_at.asc())
                    .limit(1)
                )
                if snap is not None and snap.btc_spot_usd:
                    entry_spot = round(float(snap.btc_spot_usd), 2)
            except (ValueError, TypeError, KeyError, RuntimeError) as exc:
                logger.debug("Snapshot entry spot lookup skipped: %s", exc)

        entry_utc_iso: str | None = None
        entry_ist_str: str | None = None
        if entry_dt is not None:
            dt_utc = entry_dt if entry_dt.tzinfo else entry_dt.replace(tzinfo=UTC)
            entry_utc_iso = dt_utc.isoformat()
            entry_ist_str = dt_utc.astimezone(IST).strftime("%d %b, %I:%M:%S %p IST")

        meta = {
            "entry_time_utc": entry_utc_iso,
            "entry_time_ist": entry_ist_str,
            "entry_spot_usd": round(float(entry_spot), 2) if entry_spot is not None else None,
        }
        p.update(meta)
        ckey = (ok, sym, float(p.get("size") or 0), float(p.get("entry_price") or 0))
        if ckey not in _POS_ENTRY_META_CACHE and len(_POS_ENTRY_META_CACHE) >= 512:
            _POS_ENTRY_META_CACHE.pop(next(iter(_POS_ENTRY_META_CACHE)))
        _POS_ENTRY_META_CACHE[ckey] = meta


_LAST_SNAP_TS: dict[str, datetime] = {}
_LAST_SEEN_POSITION_SYMS: dict[str, set[str]] = {}
_INTRADAY_CACHE: dict[tuple[str, str, str | None], tuple[float, dict]] = {}
_INTRADAY_TTL_SEC = 55.0
_INTRADAY_HIST_TTL_SEC = 300.0


async def capture_active_snapshot(db, account=None, *, force: bool = False) -> dict | None:
    """Capture a 1-minute portfolio & active-position MTM snapshot for intraday tracking."""
    creds = resolve_user_delta_credentials(account)
    if creds is None:
        return None
    owner_key = owner_key_for(account)
    user_id = account.id if account is not None else None
    client = DeltaClient(*creds)

    if not force:
        mem_last = _LAST_SNAP_TS.get(owner_key)
        if mem_last is not None and (datetime.now(UTC) - mem_last).total_seconds() < 50:
            return None
        last_sampled_at = await db.scalar(
            select(ActiveTradeSnapshot.sampled_at)
            .where(ActiveTradeSnapshot.owner_key == owner_key)
            .order_by(ActiveTradeSnapshot.sampled_at.desc())
            .limit(1)
        )
        if last_sampled_at is not None:
            last_ts = last_sampled_at if last_sampled_at.tzinfo else last_sampled_at.replace(tzinfo=UTC)
            _LAST_SNAP_TS[owner_key] = last_ts
            if (datetime.now(UTC) - last_ts).total_seconds() < 50:
                return None

    balances_raw, positions_raw = await asyncio.gather(
        client.wallet_balances(),
        client.margined_positions(),
    )
    open_raw = [p for p in positions_raw if _num(p.get("size")) != 0]
    has_btc_opt = any(
        str(p.get("product_symbol") or (p.get("product") or {}).get("symbol") or "").upper().startswith(("C-BTC-", "P-BTC-"))
        for p in open_raw
    )
    has_xaut_pos = any(
        "-XAUT-" in str(p.get("product_symbol") or (p.get("product") or {}).get("symbol") or "").upper()
        for p in open_raw
    )
    btc_tickers = await public_btc_option_tickers() if has_btc_opt else []
    xaut_tickers = await public_option_tickers("XAUT") if has_xaut_pos else []
    tickers = [*btc_tickers, *xaut_tickers] if has_xaut_pos else btc_tickers
    ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
    positions = _enrich_positions(positions_raw, ticker_by_symbol)
    await _attach_position_entry_meta(db, account, positions, client)
    total_bal = sum(_to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD")) for b in balances_raw)
    total_upnl = sum(p["unrealized_pnl_usd"] for p in positions)
    net_delta = sum(_num((p.get("greeks") or {}).get("delta")) for p in positions)
    btc_spot_val = next((_num(t.get("spot_price")) for t in btc_tickers if t.get("spot_price")), None)
    if btc_spot_val is None:
        btc_spot_val = await public_btc_spot()
    xaut_spot_val = next((_num(t.get("spot_price")) for t in xaut_tickers if t.get("spot_price")), None)
    spot = btc_spot_val

    now_utc = datetime.now(UTC)
    today_ist = now_utc.astimezone(IST).date()
    daily_snap = await db.scalar(
        select(PortfolioDailySnapshot)
        .where(
            PortfolioDailySnapshot.owner_key == owner_key,
            PortfolioDailySnapshot.snapshot_date == today_ist,
        )
        .limit(1)
    )
    realized_today = round(float(daily_snap.net_realized_pnl_usd), 4) if daily_snap else 0.0
    compact_positions = [
        {
            "symbol": p["symbol"],
            "side": p["side"],
            "size": p["abs_size"],
            "contract_type": p["contract_type"],
            "contract_value": p["contract_value"],
            "settlement_asset": p["settlement_asset"],
            "entry_price": p["entry_price"],
            "mark_price": p["mark_price"],
            "unrealized_pnl_usd": p["unrealized_pnl_usd"],
            "delta": (p.get("greeks") or {}).get("delta"),
            "theta": (p.get("greeks") or {}).get("theta"),
        }
        for p in positions
    ]
    row = ActiveTradeSnapshot(
        owner_key=owner_key,
        user_id=user_id,
        sampled_at=now_utc,
        trade_date_ist=today_ist,
        total_balance_usd=round(total_bal, 4),
        total_unrealized_pnl_usd=round(total_upnl, 4),
        realized_today_usd=realized_today,
        net_delta=round(net_delta, 6),
        btc_spot_usd=round(spot, 2) if spot else None,
        positions_count=len(positions),
        positions_json=dumps(compact_positions),
    )

    # Detect newly opened active positions (e.g. manual / external Delta trades) and send AI trade brief email
    current_syms = {p["symbol"] for p in positions if p.get("symbol")}
    prev_syms = _LAST_SEEN_POSITION_SYMS.get(owner_key)
    if prev_syms is None:
        prev_snap = await db.scalar(
            select(ActiveTradeSnapshot)
            .where(ActiveTradeSnapshot.owner_key == owner_key)
            .order_by(ActiveTradeSnapshot.sampled_at.desc())
            .limit(1)
        )
        if prev_snap and prev_snap.positions_json:
            try:
                prev_syms = {str(x.get("symbol")) for x in loads(prev_snap.positions_json) if x.get("symbol")}
            except ValueError:
                prev_syms = set()
        else:
            prev_syms = set()
    _LAST_SEEN_POSITION_SYMS[owner_key] = current_syms
    new_syms = current_syms - prev_syms
    if new_syms and account is not None:
        from app.models.algo_models import AlgoTradeCycle

        recent_algo = await db.scalar(
            select(AlgoTradeCycle)
            .where(
                AlgoTradeCycle.owner_key == owner_key,
                AlgoTradeCycle.status == "open",
                AlgoTradeCycle.entry_time_utc >= now_utc - timedelta(minutes=3),
            )
            .order_by(AlgoTradeCycle.entry_time_utc.desc())
            .limit(1)
        )
        algo_syms = {recent_algo.call_symbol, recent_algo.put_symbol} if recent_algo else set()
        if not new_syms.issubset(algo_syms):
            est_fees = _estimate_positions_roundtrip_fee_usd(positions)
            bp_enabled = bool(getattr(account, "balance_protection_enabled", False))
            bp_raw = float(getattr(account, "balance_protection_max_loss_usd", 0) or 0)
            bp_unit = getattr(account, "balance_protection_max_loss_unit", "usd") or "usd"
            if bp_unit == "percent":
                day_cap = (
                    float(daily_snap.opening_balance_usd)
                    if daily_snap is not None and float(daily_snap.opening_balance_usd or 0) > 0
                    else total_bal
                )
                bp_loss = round(day_cap * (bp_raw / 100.0), 2) if day_cap > 0 else 0.0
            else:
                bp_loss = bp_raw
            all_xaut = all("XAUT" in str(s).upper() or "XAUUSD" in str(s).upper() for s in new_syms)
            email_spot = xaut_spot_val if all_xaut else btc_spot_val
            if all_xaut and email_spot is None:
                email_spot = await public_xaut_spot()
            entry_time_lbl = next((p.get("entry_time_ist") for p in positions if p.get("entry_time_ist")), None) or now_utc.astimezone(IST).strftime("%d %b, %I:%M:%S %p IST")
            bp_details: dict[str, Any] = {
                "New Positions": ", ".join(sorted(new_syms)),
                "Total Open Legs": len(positions),
                "Entry Time (IST)": entry_time_lbl,
                "Wallet Balance": f"${total_bal:,.2f}",
                "Net Delta": f"{net_delta:+.4f}",
                "Hard Stop Loss": f"-${bp_loss:.2f}" if (bp_enabled and bp_loss > 0) else "Disabled",
            }
            if getattr(account, "balance_protection_breakeven_enabled", False):
                bp_details["Breakeven Lock"] = f"At {account.balance_protection_breakeven_activation_usd} -> +${account.balance_protection_breakeven_profit_usd or '1'} buffer"
            if getattr(account, "balance_protection_trailing_enabled", False):
                bp_details["Trailing SL"] = f"At {account.balance_protection_trail_activation_usd} · Trail offset {account.balance_protection_trail_offset_usd}"
            fire_action_email(
                account,
                event_type="ACTIVE TRADE ENTERED",
                title=f"New active trade · {', '.join(sorted(new_syms)[:3])}",
                subtitle=f"Detected {len(new_syms)} new open position(s) on Delta Exchange ({len(positions)} total active).",
                mode="LIVE",
                pnl_usd=round(total_upnl, 2),
                fees_usd=est_fees,
                peak_pnl_usd=round(max(0.0, total_upnl), 2),
                floor_pnl_usd=-abs(bp_loss) if (bp_enabled and bp_loss > 0) else None,
                spot_usd=email_spot,
                positions=positions,
                details=bp_details,
            )

    db.add(row)
    await db.flush()
    _LAST_SNAP_TS[owner_key] = now_utc
    day_key = today_ist.isoformat()
    for k in [k for k in _INTRADAY_CACHE if k[0] == owner_key and k[1] == day_key]:
        _INTRADAY_CACHE.pop(k, None)
    return {
        "sampled_at": now_utc.astimezone(IST).isoformat(),
        "total_balance_usd": row.total_balance_usd,
        "total_unrealized_pnl_usd": row.total_unrealized_pnl_usd,
        "positions_count": row.positions_count,
    }


async def intraday_tracking(db, account, *, target_date: date | None = None, symbol: str | None = None) -> dict:
    owner_key = owner_key_for(account)
    today_ist = datetime.now(UTC).astimezone(IST).date()
    day_ist = target_date or today_ist
    ttl = _INTRADAY_HIST_TTL_SEC if day_ist < today_ist else _INTRADAY_TTL_SEC
    cache_key = (owner_key, day_ist.isoformat(), symbol)
    cached = _INTRADAY_CACHE.get(cache_key)
    if cached is not None and (time_mod.monotonic() - cached[0]) < ttl:
        return cached[1]
    stmt = (
        select(ActiveTradeSnapshot)
        .where(
            ActiveTradeSnapshot.owner_key == owner_key,
            ActiveTradeSnapshot.trade_date_ist == day_ist,
        )
        .order_by(ActiveTradeSnapshot.sampled_at.asc())
    )
    rows = (await db.scalars(stmt)).all()
    if not rows and day_ist == datetime.now(UTC).astimezone(IST).date():
        # Seed an immediate sample on first visit today
        await capture_active_snapshot(db, account, force=True)
        rows = (await db.scalars(stmt)).all()

    daily_snap = (
        await db.scalar(
            select(PortfolioDailySnapshot)
            .where(
                PortfolioDailySnapshot.owner_key == owner_key,
                PortfolioDailySnapshot.snapshot_date == day_ist,
            )
            .limit(1)
        )
        if hasattr(db, "scalar")
        else None
    )
    gross_realized_day = round(float(daily_snap.gross_realized_pnl_usd), 2) if daily_snap else 0.0
    fees_day = round(float(daily_snap.fees_usd), 2) if daily_snap else 0.0
    net_realized_day = round(float(daily_snap.net_realized_pnl_usd), 2) if daily_snap else 0.0
    parsed_day_trades: list[tuple[datetime, float, float]] = []
    if daily_snap is not None:
        try:
            for tr in loads(daily_snap.trades_json or "[]"):
                t_raw = tr.get("time_ist")
                if not t_raw:
                    continue
                t_dt = datetime.fromisoformat(str(t_raw))
                if t_dt.tzinfo is None:
                    t_dt = t_dt.replace(tzinfo=IST)
                parsed_day_trades.append((t_dt, _num(tr.get("net_pnl_usd")), _num(tr.get("fees_usd"))))
            parsed_day_trades.sort(key=lambda x: x[0])
        except (ValueError, TypeError):
            parsed_day_trades = []

    minute_samples = {}
    for row in rows:
        sampled_at = row.sampled_at
        dt_ist = (sampled_at if sampled_at.tzinfo else sampled_at.replace(tzinfo=UTC)).astimezone(IST)
        minute_samples[dt_ist.replace(second=0, microsecond=0)] = (row, dt_ist)

    portfolio_series = []
    trade_series: dict[str, list[dict]] = defaultdict(list)
    tr_idx = 0
    cum_realized_at_pt = 0.0
    cum_fees_at_pt = 0.0
    for r, dt_ist in minute_samples.values():
        while tr_idx < len(parsed_day_trades) and parsed_day_trades[tr_idx][0] <= dt_ist:
            cum_realized_at_pt += parsed_day_trades[tr_idx][1]
            cum_fees_at_pt += parsed_day_trades[tr_idx][2]
            tr_idx += 1
        timestamp = {"time_ist": dt_ist.strftime("%H:%M"), "sampled_at": dt_ist.isoformat()}
        try:
            pos_list = loads(r.positions_json or "[]")
        except ValueError:
            pos_list = []
        position_pnls = [_snapshot_position_pnl(p) for p in pos_list]
        total_pnl = sum(position_pnls) if len(pos_list) == r.positions_count else r.total_unrealized_pnl_usd
        realized_today = round(cum_realized_at_pt, 2) if parsed_day_trades else round(r.realized_today_usd or net_realized_day, 2)
        fees_today = round(cum_fees_at_pt, 2) if parsed_day_trades else fees_day
        day_pnl = round(realized_today + total_pnl, 2)
        net_equity = _snapshot_net_equity_usd(r.total_balance_usd, pos_list, total_pnl)
        active_trades = [
            f"{p.get('symbol')} ({str(p.get('side') or '').upper()} {abs(int(_num(p.get('size'))))})"
            for p in pos_list
            if p.get("symbol")
        ]
        portfolio_series.append(
            {
                **timestamp,
                "total_balance_usd": net_equity,
                "unrealized_pnl_usd": round(total_pnl, 2),
                "realized_today_usd": realized_today,
                "fees_today_usd": fees_today,
                "day_pnl_usd": day_pnl,
                "equity_usd": net_equity,
                "btc_spot_usd": r.btc_spot_usd,
                "positions_count": r.positions_count,
                "active_trades": active_trades,
            }
        )
        for p, pnl in zip(pos_list, position_pnls, strict=True):
            sym = p.get("symbol")
            if not sym:
                continue
            trade_series[sym].append(
                {
                    **timestamp,
                    "unrealized_pnl_usd": round(pnl, 4),
                    "mark_price": _num(p.get("mark_price")),
                    "entry_price": _num(p.get("entry_price")),
                    "btc_spot_usd": r.btc_spot_usd,
                    "side": p.get("side"),
                    "size": p.get("size"),
                }
            )

    def _stats_for(pts: list[dict], key: str) -> dict:
        if not pts:
            return {"peak_usd": None, "peak_time_ist": None, "trough_usd": None, "trough_time_ist": None, "minutes_in_profit": 0, "minutes_in_loss": 0, "time_in_profit_pct": None}
        peak_pt = max(pts, key=lambda x: _num(x.get(key)))
        trough_pt = min(pts, key=lambda x: _num(x.get(key)))
        profit_mins = sum(1 for x in pts if _num(x.get(key)) > 0)
        loss_mins = sum(1 for x in pts if _num(x.get(key)) < 0)
        return {
            "peak_usd": round(_num(peak_pt.get(key)), 2),
            "peak_time_ist": peak_pt["time_ist"],
            "trough_usd": round(_num(trough_pt.get(key)), 2),
            "trough_time_ist": trough_pt["time_ist"],
            "minutes_in_profit": profit_mins,
            "minutes_in_loss": loss_mins,
            "time_in_profit_pct": round(profit_mins / len(pts) * 100, 1),
        }

    tracked_symbols = sorted(trade_series)
    chosen_symbol = symbol or next(iter(tracked_symbols), None)
    chosen_pts = trade_series.get(chosen_symbol, []) if chosen_symbol else []

    opening_eq = portfolio_series[0]["equity_usd"] if portfolio_series else 0.0
    for pt in portfolio_series:
        pt["equity_pnl_usd"] = round(pt["equity_usd"] - opening_eq, 2)

    opening_balance_day = (
        round(float(daily_snap.opening_balance_usd), 2)
        if daily_snap is not None
        else (portfolio_series[0]["total_balance_usd"] if portfolio_series else 0.0)
    )
    result = {
        "date": day_ist.isoformat(),
        "samples_count": len(portfolio_series),
        "portfolio_series": portfolio_series,
        "portfolio_stats": _stats_for(portfolio_series, "day_pnl_usd"),
        "equity_stats": _stats_for(portfolio_series, "equity_pnl_usd"),
        "day_summary": {
            "opening_balance_usd": opening_balance_day,
            "gross_realized_usd": gross_realized_day,
            "fees_usd": fees_day,
            "net_realized_usd": net_realized_day,
        },
        "tracked_symbols": tracked_symbols,
        "selected_symbol": chosen_symbol,
        "trade_series": chosen_pts,
        "trade_stats": _stats_for(chosen_pts, "unrealized_pnl_usd"),
    }
    # Each response can hold 1,440 samples plus position details. A TTL alone
    # doesn't release old dates when nobody ever requests them again.
    now = time_mod.monotonic()
    for key, (stamp, _) in list(_INTRADAY_CACHE.items()):
        if now - stamp >= _INTRADAY_HIST_TTL_SEC:
            del _INTRADAY_CACHE[key]
    _INTRADAY_CACHE.pop(cache_key, None)
    while len(_INTRADAY_CACHE) >= 4:
        _INTRADAY_CACHE.pop(next(iter(_INTRADAY_CACHE)))
    _INTRADAY_CACHE[cache_key] = (now, result)
    return result


async def portfolio_overview(account, db=None) -> dict:
    client = require_delta_client(account)
    fetch_txs = getattr(client, "all_wallet_transactions", None)
    fetch_orders = getattr(client, "all_order_history", None)

    async def _empty():
        return []

    balances_raw, positions_raw, orders_raw, fills_raw, txs_raw, order_hist_raw, btc_tickers = await asyncio.gather(
        client.wallet_balances(),
        client.margined_positions(),
        client.open_orders(),
        client.all_recent_fills(max_pages=10),
        fetch_txs(max_pages=20) if callable(fetch_txs) else _empty(),
        fetch_orders(max_pages=15) if callable(fetch_orders) else _empty(),
        public_btc_option_tickers(),
    )
    has_xaut_pos = any(
        "-XAUT-" in str(p.get("product_symbol") or (p.get("product") or {}).get("symbol") or "").upper()
        for p in positions_raw
    )
    tickers = [*btc_tickers, *(await public_option_tickers("XAUT"))] if has_xaut_pos else btc_tickers
    ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
    positions = _enrich_positions(positions_raw, ticker_by_symbol)
    await _attach_position_entry_meta(db, account, positions, client)

    total_bal_usd = avail_usd = blocked_usd = 0.0
    balances = []
    for bal in balances_raw:
        asset = str(bal.get("asset_symbol") or "USD")
        balance = _num(bal.get("balance"))
        available = _num(bal.get("available_balance"))
        order_m = _num(bal.get("order_margin"))
        pos_m = _num(bal.get("position_margin"))
        upnl = _num(bal.get("unrealized_pnl"))
        if balance == 0 and available == 0 and order_m == 0 and pos_m == 0:
            continue
        balances.append(
            {
                "asset_symbol": asset,
                "balance": round(balance, 6),
                "available_balance": round(available, 6),
                "order_margin": round(order_m, 6),
                "position_margin": round(pos_m, 6),
                "unrealized_pnl": round(upnl, 6),
                "balance_usd": round(_to_usd(balance, asset), 2),
            }
        )
        total_bal_usd += _to_usd(balance, asset)
        avail_usd += _to_usd(available, asset)
        blocked_usd += _to_usd(order_m + pos_m, asset)

    pos_upnl = sum(p["unrealized_pnl_usd"] for p in positions)

    daily_rows, stats = _reconcile_daily_ledger(txs_raw, order_hist_raw, fills_raw)
    if db is not None:
        await _persist_daily_snapshots(db, owner_key_for(account), account.id if account else None, daily_rows)

    net_greeks = {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
    for p in positions:
        g = p.get("greeks") or {}
        for k in net_greeks:
            net_greeks[k] += _num(g.get(k))

    spot = next((_num(t.get("spot_price")) for t in btc_tickers if t.get("spot_price")), None)
    if spot is None:
        spot, xaut_spot = await asyncio.gather(public_btc_spot(), public_xaut_spot())
    else:
        xaut_spot = await public_xaut_spot()

    return {
        "inr_per_usd": INR_PER_USD,
        "btc_spot_usd": round(spot, 2) if spot is not None else None,
        "xaut_spot_usd": round(xaut_spot, 2) if xaut_spot is not None else None,
        "summary": {
            "total_balance_usd": round(total_bal_usd, 2),
            "available_balance_usd": round(avail_usd, 2),
            "blocked_margin_usd": round(blocked_usd, 2),
            "margin_utilization_pct": round((blocked_usd / total_bal_usd) * 100, 2) if total_bal_usd > 0 else 0.0,
            "unrealized_pnl_usd": round(pos_upnl, 2),
            "total_deposits_usd": stats["total_deposits_usd"],
            "total_withdrawals_usd": stats["total_withdrawals_usd"],
            "total_referral_usd": stats["total_referral_usd"],
            "realized_pnl_usd": stats["gross_realized_pnl_usd"],
            "orders_realized_gross_usd": stats["orders_realized_gross_usd"],
            "total_fees_usd": stats["total_fees_usd"],
            "net_realized_pnl_usd": stats["net_realized_pnl_usd"],
            "net_account_pnl_usd": round(total_bal_usd - (stats["total_deposits_usd"] - stats["total_withdrawals_usd"]), 2)
            if (stats["total_deposits_usd"] or stats["total_withdrawals_usd"])
            else stats["net_realized_pnl_usd"],
            "max_drawdown_usd": stats["max_drawdown_usd"],
            "open_positions_count": len(positions),
            "open_orders_count": len(orders_raw),
            "fills_sampled": len(fills_raw),
            "orders_sampled": len(order_hist_raw),
            "win_rate_pct": stats["win_rate_pct"],
            "profit_factor": stats["profit_factor"],
            "best_fill_pnl_usd": stats["best_trade_pnl_usd"],
            "worst_fill_pnl_usd": stats["worst_trade_pnl_usd"],
        },
        "net_greeks": {k: round(v, 5) for k, v in net_greeks.items()},
        "balances": balances,
        "positions": positions,
        "daily_ledger": list(reversed(daily_rows)),
        "charts": {
            "balance_curve": [
                {
                    "date": r["date"],
                    "closing_balance_usd": r["closing_balance_usd"],
                    "deposits_usd": r["deposits_usd"],
                }
                for r in daily_rows
            ],
            "equity_curve": [
                {
                    "date": r["date"],
                    "daily_net_usd": r["net_pnl_usd"],
                    "cumulative_net_usd": r["cumulative_net_pnl_usd"],
                    "fees_usd": r["fees_usd"],
                }
                for r in daily_rows
            ],
            "drawdown_curve": [
                {"date": r["date"], "drawdown_usd": r["drawdown_usd"]}
                for r in daily_rows
            ],
            "daily_pnl": [
                {
                    "date": r["date"],
                    "gross_pnl_usd": r["gross_pnl_usd"],
                    "net_pnl_usd": r["net_pnl_usd"],
                    "fees_usd": r["fees_usd"],
                    "trade_count": r["trade_count"],
                }
                for r in daily_rows
            ],
            "by_contract_type": stats["by_contract_type"],
        },
    }


async def portfolio_day_detail(account, day: date, db=None) -> dict:
    """Return day-wise balance breakdown, trade list with P&L, and any 1m intraday snapshots."""
    if db is not None:
        snap = await db.scalar(
            select(PortfolioDailySnapshot).where(
                PortfolioDailySnapshot.owner_key == owner_key_for(account),
                PortfolioDailySnapshot.snapshot_date == day,
            )
        )
        intraday = await intraday_tracking(db, account, target_date=day)
        if snap is not None:
            return {
                "date": snap.snapshot_date.isoformat(),
                "opening_balance_usd": snap.opening_balance_usd,
                "closing_balance_usd": snap.closing_balance_usd,
                "deposits_usd": snap.deposits_usd,
                "withdrawals_usd": round(getattr(snap, "withdrawals_usd", 0.0) or 0.0, 2),
                "trading_cashflow_usd": snap.trading_cashflow_usd,
                "settlements_usd": snap.settlements_usd,
                "gross_pnl_usd": snap.gross_realized_pnl_usd,
                "fees_usd": snap.fees_usd,
                "net_pnl_usd": snap.net_realized_pnl_usd,
                "trade_count": snap.trade_count,
                "wins": snap.wins,
                "losses": snap.losses,
                "trades": loads(snap.trades_json or "[]"),
                "intraday": intraday,
                "exit_reasons": await exit_reasons(db, account),
            }
    overview = await portfolio_overview(account, db=db)
    match = next((r for r in overview["daily_ledger"] if r["date"] == day.isoformat()), None)
    if match is None:
        raise HTTPException(404, f"No portfolio ledger records found for {day.isoformat()}.")
    intraday = await intraday_tracking(db, account, target_date=day) if db is not None else None
    return {**match, "intraday": intraday, "exit_reasons": await exit_reasons(db, account)}


def client_order_id(tag: str, product_id, *, unique: bool = False) -> str:
    """Delta client_order_id (<= 32 chars) tying an exchange order to the cycle that sent it.
    `unique` adds a time suffix for orders that may be re-sent (exit retries), so an id is never reused."""
    suffix = f"-{time_mod.time_ns() // 1_000_000 % 10**8}" if unique else ""
    return f"{tag}-{product_id}{suffix}"[:32]


def is_protective_order(order: dict) -> bool:
    """Reduce-only and stop orders guard a position; an emergency stop must leave them working."""
    return bool(order.get("reduce_only")) or bool(order.get("stop_order_type"))


async def cancel_opening_orders(client: DeltaClient) -> tuple[list[dict], list[str]]:
    """Cancel every resting order that could open or add to a position. Returns (cancelled, errors)."""
    targets = [o for o in await client.open_orders() if not is_protective_order(o)]
    results = await asyncio.gather(
        *(client.cancel_order(int(o["id"]), int(o["product_id"])) for o in targets), return_exceptions=True
    )
    cancelled, errors = [], []
    for order, res in zip(targets, results, strict=True):
        label = f"{order.get('product_symbol') or order.get('product_id')} #{order.get('id')}"
        if isinstance(res, Exception):
            errors.append(f"cancel {label}: {getattr(res, 'detail', res)}")
        else:
            cancelled.append({"id": order.get("id"), "symbol": order.get("product_symbol"), "side": order.get("side"), "size": order.get("size")})
    return cancelled, errors


async def close_all_active_positions(client: DeltaClient, positions: list[dict], *, tag: str | None = None) -> list[dict]:
    """Close every open position via market reduce-only orders (`tag` labels them with a client_order_id)."""
    close_specs: list[tuple[dict, dict]] = []
    for pos in positions:
        product_id = pos.get("product_id")
        size = _num(pos.get("size"))
        abs_size = pos.get("abs_size") or abs(size)
        if not product_id or size == 0 or not abs_size:
            continue
        close_side = "sell" if size > 0 else "buy"
        body = {
            "product_id": int(product_id),
            "side": close_side,
            "size": abs_size,
            "order_type": "market_order",
            "reduce_only": True,
        }
        if tag:
            body["client_order_id"] = client_order_id(tag, product_id, unique=True)
        close_specs.append((pos, body))
    if not close_specs:
        return []
    results = await asyncio.gather(
        *(client.place_order(body) for _, body in close_specs),
        return_exceptions=True,
    )
    closed: list[dict] = []
    for (pos, body), res in zip(close_specs, results, strict=False):
        if isinstance(res, HTTPException) and "client_order_id" in body and res.status_code not in (403, 429):
            # An exit must never fail over a label: resend once untagged. 403 (trading mode) and 429 would fail again.
            untagged = {k: v for k, v in body.items() if k != "client_order_id"}
            try:
                res = await client.place_order(untagged)
            except Exception as exc:  # noqa: BLE001 - logged below like the first failure
                res = exc
        if isinstance(res, Exception):
            logger.error("Balance protection failed to close %s: %s", pos.get("symbol"), res)
        else:
            closed.append({"symbol": pos.get("symbol"), "product_id": pos.get("product_id"), "order": res})
    return closed


EXIT_AUDIT_KIND = "position_exit"


def record_exit_reason(db, account, closed: list[dict], reason: str) -> None:
    """Remember why the app sent these exit orders: Delta only reports their source as "api"."""
    order_ids = [str(oid) for c in closed if (oid := (c.get("order") or {}).get("id")) is not None]
    if db is None or not order_ids or not hasattr(db, "add"):
        return
    detail = dumps({"order_ids": order_ids, "reason": reason[:512]})
    db.add(AuditEvent(user_id=getattr(account, "id", None), owner_key=owner_key_for(account), kind=EXIT_AUDIT_KIND, detail=detail))


async def exit_reasons(db, account) -> dict[str, str]:
    """Exit order id -> why the app closed it."""
    if db is None:
        return {}
    # ponytail: newest 2000 exits per account; filter by the requested dates if history ever outgrows that.
    details = await db.scalars(
        select(AuditEvent.detail)
        .where(AuditEvent.owner_key == owner_key_for(account), AuditEvent.kind == EXIT_AUDIT_KIND)
        .order_by(AuditEvent.id.desc())
        .limit(2000)
    )
    return {oid: event["reason"] for event in map(loads, details) for oid in event["order_ids"]}


def _position_set_key(positions: list[dict]) -> str:
    return ",".join(sorted(f"{p.get('symbol')}:{_num(p.get('size')):g}" for p in positions))[:512]


async def _reset_protection_trail_state(db, account) -> None:
    if account is None:
        return
    if (
        getattr(account, "balance_protection_peak_pnl_usd", None) is not None
        or getattr(account, "balance_protection_locked_floor_usd", None) is not None
    ):
        account.balance_protection_peak_pnl_usd = None
        account.balance_protection_locked_floor_usd = None
        if db is not None:
            await db.flush()


def _estimate_positions_roundtrip_fee_usd(positions: list[dict]) -> float:
    """Estimate round-trip (entry + exit) Delta Exchange India trading fees in USD for open positions."""
    total_fee = 0.0
    for p in positions:
        qty = abs(_num(p.get("size"))) * _num(p.get("contract_value"), 0.001)
        if qty <= 0:
            continue
        entry_px = _num(p.get("entry_price"))
        mark_px = _num(p.get("exit_price") or p.get("mark_price") or entry_px)
        rate = _num(p.get("taker_fee_rate"))
        if _is_option(p.get("contract_type"), p.get("symbol")):
            spot = _num(p.get("spot_price"))
            rate = rate or DEFAULT_OPTION_TAKER_FEE_RATE
            total_fee += (option_fee_per_btc(_num(p.get("entry_spot_usd")) or spot, entry_px, rate) + option_fee_per_btc(spot, mark_px, rate)) * qty
        else:
            total_fee += (entry_px + mark_px) * qty * (rate or DEFAULT_FUTURES_TAKER_FEE_RATE) * (1 + GST_ON_FEES)
    return round(total_fee, 4)


async def evaluate_balance_protection(
    db,
    account,
    positions: list[dict],
    client: DeltaClient | None = None,
) -> dict | None:
    """Close all active positions if hard loss limit, portfolio breakeven floor, or trailing SL is hit.

    Monitors combined unrealized P&L without modifying any SL/TP orders on Delta Exchange.
    """
    if account is None or not getattr(account, "delta_key_encrypted", None):
        return None
    hard_loss_enabled = bool(getattr(account, "balance_protection_enabled", False))
    breakeven_enabled = bool(getattr(account, "balance_protection_breakeven_enabled", False))
    trailing_enabled = bool(getattr(account, "balance_protection_trailing_enabled", False))
    if not (hard_loss_enabled or breakeven_enabled or trailing_enabled):
        return None
    if not positions:
        await _reset_protection_trail_state(db, account)
        return None

    max_loss_raw = abs(_num(getattr(account, "balance_protection_max_loss_usd", "50"), 50.0))
    max_loss_unit = getattr(account, "balance_protection_max_loss_unit", "usd") or "usd"
    total_upnl = round(sum(_num(p.get("unrealized_pnl_usd")) for p in positions), 4)

    today_realized_net = 0.0
    day_balance_usd: float | None = None
    max_loss = max_loss_raw
    if max_loss_unit == "percent":
        owner_key = owner_key_for(account)
        today_ist = datetime.now(UTC).astimezone(IST).date()
        daily_snap = (
            await db.scalar(
                select(PortfolioDailySnapshot)
                .where(
                    PortfolioDailySnapshot.owner_key == owner_key,
                    PortfolioDailySnapshot.snapshot_date == today_ist,
                )
                .limit(1)
            )
            if db is not None
            else None
        )
        if daily_snap is not None:
            today_realized_net = round(float(daily_snap.net_realized_pnl_usd or 0.0), 4)
            snap_open = float(daily_snap.opening_balance_usd or 0.0)
            snap_dep = float(daily_snap.deposits_usd or 0.0)
            if snap_open > 0:
                day_balance_usd = round(snap_open, 4)
            elif snap_dep > 0:
                day_balance_usd = round(snap_dep, 4)
        if (day_balance_usd is None or day_balance_usd <= 0) and client is not None:
            try:
                bals = await client.wallet_balances()
                wallet_usd = sum(
                    _to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD"))
                    for b in bals
                )
                approx_open = wallet_usd - today_realized_net
                if approx_open > 0:
                    day_balance_usd = round(approx_open, 4)
            except (httpx.HTTPError, HTTPException, ValueError, TypeError) as exc:
                logger.debug("Wallet balance fallback for day balance protection failed: %s", exc)
        max_loss = round(day_balance_usd * (max_loss_raw / 100.0), 4) if (day_balance_usd and day_balance_usd > 0) else 0.0

    trigger_kind: str | None = None
    trigger_detail: str = ""
    new_peak: float | None = None
    new_floor: float | None = None
    # Judge the hard limit on what closing now would actually realize: walked-book exit price
    # (slippage beyond top-of-book) minus round-trip fees, not the quoted unrealized P&L.
    realizable = round(sum(_num(p.get("realizable_pnl_usd", p.get("unrealized_pnl_usd"))) for p in positions), 4)
    exit_fees = _estimate_positions_roundtrip_fee_usd(positions)
    net_exit_pnl = round(realizable - exit_fees, 4)
    evaluated_loss_pnl = round(today_realized_net + net_exit_pnl, 4) if max_loss_unit == "percent" else net_exit_pnl
    if hard_loss_enabled and max_loss > 0 and evaluated_loss_pnl <= -max_loss:
        trigger_kind = "max_loss"
        if max_loss_unit == "percent" and day_balance_usd:
            trigger_detail = (
                f"day net P&L ${evaluated_loss_pnl:.2f} (realized today ${today_realized_net:.2f} + exit "
                f"${net_exit_pnl:.2f}; quoted ${total_upnl:.2f}, fees ${exit_fees:.2f}) hit "
                f"-{max_loss_raw:g}% of day capital ${day_balance_usd:.2f} (-${max_loss:.2f})"
            )
        else:
            trigger_detail = (
                f"net exit P&L ${net_exit_pnl:.2f} (quoted ${total_upnl:.2f}, book slippage "
                f"${total_upnl - realizable:.2f}, fees ${exit_fees:.2f}; limit -${max_loss:.2f})"
            )
    elif breakeven_enabled or trailing_enabled:
        position_key = _position_set_key(positions)
        stored_key = getattr(account, "balance_protection_position_key", None)
        if stored_key is not None and stored_key != position_key:
            # Different positions than the peak/floor were earned on (algo exited, roll, partial close):
            # an old +$40 floor must not instantly market-close a fresh position set.
            account.balance_protection_peak_pnl_usd = None
            account.balance_protection_locked_floor_usd = None
        if stored_key != position_key and hasattr(account, "balance_protection_position_key"):
            account.balance_protection_position_key = position_key
        prev_peak = getattr(account, "balance_protection_peak_pnl_usd", None)
        prev_floor = getattr(account, "balance_protection_locked_floor_usd", None)
        new_peak = round(max(float(prev_peak) if prev_peak is not None else total_upnl, total_upnl), 4)

        candidate_floors: list[float] = []
        floor_notes: list[str] = []
        est_fees_val: float | None = None
        be_floor: float | None = None
        trailing_floor: float | None = None
        trail_active = False
        trail_calc_summary: str | None = None

        def _resolve_tp_ref() -> float:
            tp_cfg = getattr(account, "default_take_profit", None)
            if isinstance(tp_cfg, dict) and tp_cfg.get("value") is not None:
                tp_val = _num(tp_cfg.get("value"), 0.0)
                tp_unit = str(tp_cfg.get("unit") or "percent")
                if tp_unit == "percent" and tp_val > 0:
                    credit_usd = sum(
                        _num(p.get("entry_price")) * (_num(p.get("abs_size")) or abs(_num(p.get("size")))) * _num(p.get("contract_value"), 0.001)
                        for p in positions
                        if _num(p.get("size")) < 0
                    )
                    if credit_usd > 0:
                        return credit_usd * (tp_val / 100.0)
                elif tp_unit == "usd" and tp_val > 0:
                    return tp_val
            return max_loss

        def _resolve_act_value(raw: float, unit: str) -> float:
            if unit == "percent":
                return round(_resolve_tp_ref() * (raw / 100.0), 4)
            return raw

        if breakeven_enabled:
            est_fees_val = _estimate_positions_roundtrip_fee_usd(positions)
            be_raw = max(0.0, _num(getattr(account, "balance_protection_breakeven_activation_usd", "10"), 10.0))
            be_unit = getattr(account, "balance_protection_breakeven_unit", "usd") or "usd"
            be_act = _resolve_act_value(be_raw, be_unit)
            be_buf = max(0.0, _num(getattr(account, "balance_protection_breakeven_profit_usd", "1"), 1.0))
            be_level = round(est_fees_val + be_buf, 4)
            # Same rule as the algo engine: never lock a floor the P&L has not been above yet.
            if new_peak >= be_act and (prev_floor is not None or new_peak > be_level):
                be_floor = be_level
                candidate_floors.append(be_floor)
                floor_notes.append(f"BE fees ${est_fees_val:.2f} + buffer +${be_buf:.2f}")

        if trailing_enabled:
            trail_act_raw = max(0.0, _num(getattr(account, "balance_protection_trail_activation_usd", "20"), 20.0))
            trail_act_unit = getattr(account, "balance_protection_trail_activate_unit", "usd") or "usd"
            trail_act = _resolve_act_value(trail_act_raw, trail_act_unit)

            trail_off_raw = max(0.0, _num(getattr(account, "balance_protection_trail_offset_usd", "10"), 10.0))
            trail_off_unit = getattr(account, "balance_protection_trail_offset_unit", "usd") or "usd"
            if trail_off_unit == "percent":
                trail_offset = round(max(0.0, new_peak) * (trail_off_raw / 100.0), 4)
            else:
                trail_offset = trail_off_raw

            if (prev_peak is not None and prev_peak >= trail_act) or total_upnl >= trail_act:
                trail_active = True
                trailing_floor = round(new_peak - trail_offset, 4)
                candidate_floors.append(trailing_floor)
                floor_notes.append(f"Trail peak +${new_peak:.2f} - ${trail_offset:.2f}")
                act_desc = (
                    f"{trail_act_raw:g}% of TP (+${trail_act:.2f})"
                    if trail_act_unit == "percent"
                    else f"+${trail_act:.2f}"
                )
                off_desc = (
                    f"{trail_off_raw:g}% of Peak (-${trail_offset:.2f})"
                    if trail_off_unit == "percent"
                    else f"-${trail_offset:.2f}"
                )
                trail_calc_summary = f"Peak +${new_peak:.2f} {off_desc} = +${trailing_floor:.2f} (Activated at {act_desc})"

        if candidate_floors:
            if prev_floor is not None:
                candidate_floors.append(float(prev_floor))
            new_floor = round(max(candidate_floors), 4)
            trail_wins = trail_active and trailing_floor is not None and (be_floor is None or trailing_floor >= be_floor)
            exit_floor_pnl = round(min(total_upnl, realizable), 4)
            if exit_floor_pnl <= new_floor:
                trigger_kind = "trailing_sl" if trail_wins else "breakeven_sl"
                trigger_detail = (
                    f"{'Trailing SL' if trail_wins else 'Breakeven Lock'} at combined P&L ${exit_floor_pnl:.2f} "
                    f"(locked floor +${new_floor:.2f}, peak +${new_peak:.2f}; {', '.join(floor_notes)})"
                )
            elif prev_peak != new_peak or prev_floor != new_floor:
                account.balance_protection_peak_pnl_usd = new_peak
                account.balance_protection_locked_floor_usd = new_floor
                if db is not None:
                    await db.flush()
                newly_locked_be = prev_floor is None and new_floor is not None and not trail_active
                newly_activated_trail = (
                    trail_active
                    and new_floor is not None
                    and (prev_peak is None or float(prev_peak) < trail_act)
                    and new_peak >= trail_act
                )
                if newly_locked_be or newly_activated_trail:
                    spot_val = next((_num(p.get("spot_price")) for p in positions if p.get("spot_price")), None)
                    bp_entry_ist = next((p.get("entry_time_ist") for p in positions if p.get("entry_time_ist")), None)
                    fire_action_email(
                        account,
                        event_type="TRAILING SL ACTIVE" if trail_active else "BREAKEVEN LOCKED",
                        title="Portfolio trailing SL activated" if trail_active else "Portfolio breakeven floor locked",
                        subtitle=f"Combined unrealized P&L reached +${total_upnl:.2f}, locking a protective floor at +${new_floor:.2f}.",
                        mode="LIVE",
                        pnl_usd=total_upnl,
                        fees_usd=est_fees_val,
                        peak_pnl_usd=new_peak,
                        floor_pnl_usd=new_floor,
                        spot_usd=spot_val,
                        positions=positions,
                        details={
                            "Protection Mode": "Trailing SL" if trail_active else "Breakeven Lock",
                            "Open Positions": len(positions),
                            "Entry Time (IST)": bp_entry_ist or "—",
                            "Hard Stop Loss": f"-${max_loss:.2f}" if hard_loss_enabled else "Disabled",
                            "Floor Calculation": "; ".join(floor_notes),
                        },
                    )

    if trigger_kind is None:
        return None

    now_utc = datetime.now(UTC)
    last_triggered = getattr(account, "balance_protection_last_triggered_at", None)
    if last_triggered is not None:
        last_ts = last_triggered if last_triggered.tzinfo else last_triggered.replace(tzinfo=UTC)
        if (now_utc - last_ts).total_seconds() < 10:
            return None

    if client is None:
        creds = resolve_user_delta_credentials(account)
        if creds is None:
            return None
        client = DeltaClient(*creds, permission=permission_for(account))

    account_id = int(getattr(account, "id", 0) or 0)
    lock = _PROTECTION_LOCKS.setdefault(account_id, asyncio.Lock())
    async with lock:
        closed = await close_all_active_positions(client, positions)
        reason = f"Closed {len(closed)}/{len(positions)} active trade(s) on {trigger_detail}"
        account.balance_protection_last_triggered_at = now_utc
        account.balance_protection_last_reason = reason[:512]
        record_exit_reason(db, account, closed, reason)
        # Only reset trailing high-water mark & floor if every open position was closed.
        if len(closed) >= len(positions):
            account.balance_protection_peak_pnl_usd = None
            account.balance_protection_locked_floor_usd = None
        est_fees_val = _estimate_positions_roundtrip_fee_usd(positions)
        if db is not None and hasattr(db, "scalars") and closed:
            from app.models.algo_models import AlgoStrategy, AlgoTradeCycle

            owner_key = owner_key_for(account)
            open_cycles = (
                await db.scalars(
                    select(AlgoTradeCycle).where(
                        AlgoTradeCycle.owner_key == owner_key,
                        AlgoTradeCycle.status == "open",
                        AlgoTradeCycle.mode == "live",  # paper cycles hold no exchange positions
                    )
                )
            ).all()
            from app.services.algo_engine import (
                _cycle_positions,
                record_live_exit_orders,
            )

            for cyc in open_cycles:
                own = _cycle_positions(cyc, positions)  # each cycle books only its own legs/lots
                if not own:
                    continue
                # Account protection submits the exits; the strategy finalizes from exchange fills.
                # Recorded order ids let it resend any leg that does not fill.
                own_symbols = {p["symbol"] for p in own}
                sent = [c for c in closed if c.get("symbol") in own_symbols]
                if not sent:
                    continue
                record_live_exit_orders(cyc, sent, now_utc)
                cyc.close_reason = reason[:256]
                algo = await db.get(AlgoStrategy, cyc.algo_id)
                if algo is not None:
                    algo.last_status = "exit_pending"
                    algo.last_message = "Portfolio protection submitted exit orders; awaiting fills."
        if db is not None:
            await db.flush()
        logger.warning("Portfolio balance protection triggered for user_id=%s: %s", account.id, reason)
        event_map = {
            "max_loss": "STOP LOSS HIT",
            "breakeven_sl": "BREAKEVEN SL HIT",
            "trailing_sl": "TRAILING SL HIT",
        }
        spot_val = next((_num(p.get("spot_price")) for p in positions if p.get("spot_price")), None)
        combined_entry_px = round(sum(_num(p.get("entry_price")) for p in positions), 2)
        combined_mark_px = round(sum(_num(p.get("mark_price")) for p in positions), 2)
        bp_entry_ist = next((p.get("entry_time_ist") for p in positions if p.get("entry_time_ist")), None)
        bp_exit_ist = now_utc.astimezone(IST).strftime("%d %b %Y, %I:%M %p IST")
        hit_details: dict[str, Any] = {
            "Trigger": trigger_kind,
            "Closed Positions": f"{len(closed)}/{len(positions)}",
            "Symbols": ", ".join(str(c.get("symbol") or "") for c in closed) or "None",
            "Entry Time (IST)": bp_entry_ist or "—",
            "Exit Time (IST)": bp_exit_ist,
            "Current P&L at Hit": f"{'+' if total_upnl >= 0 else '-'}${abs(total_upnl):.2f}",
            "Max Loss Limit": f"-${max_loss:.2f}" if hard_loss_enabled else "Disabled",
        }
        if new_peak is not None:
            hit_details["Peak P&L"] = f"{'+' if new_peak >= 0 else '-'}${abs(new_peak):.2f}"
        if new_floor is not None:
            hit_details["Locked Floor"] = f"{'+' if new_floor >= 0 else '-'}${abs(new_floor):.2f}"
        if trigger_kind == "trailing_sl" and "trail_calc_summary" in locals() and trail_calc_summary:
            hit_details["Trailing SL Calculation"] = trail_calc_summary
        if combined_entry_px > 0:
            hit_details["Price at Hit"] = f"Combined Entry ${combined_entry_px:,.2f} → Mark at Hit ${combined_mark_px:,.2f}"
        fire_action_email(
            account,
            event_type=event_map.get(trigger_kind, "BALANCE PROTECTION"),
            title="Portfolio balance protection triggered",
            subtitle=reason,
            mode="LIVE",
            pnl_usd=total_upnl,
            fees_usd=est_fees_val,
            peak_pnl_usd=new_peak if trigger_kind in {"breakeven_sl", "trailing_sl"} else None,
            floor_pnl_usd=new_floor if trigger_kind in {"breakeven_sl", "trailing_sl"} else (-abs(max_loss) if hard_loss_enabled else None),
            spot_usd=spot_val,
            positions=positions,
            details=hit_details,
        )
        return {
            "triggered": True,
            "trigger_kind": trigger_kind,
            "combined_pnl_usd": total_upnl,
            "max_loss_usd": max_loss,
            "closed_count": len(closed),
            "total_positions": len(positions),
            "reason": reason,
        }


_OPTION_SYM_RE = re.compile(r"^([CP])-([A-Z0-9]+)-([0-9.]+)-([0-9A-Za-z]+)$")


def _symbols_with_exchange_stops(open_orders: list[dict]) -> set[str]:
    out: set[str] = set()
    for o in open_orders or []:
        stop_type = str(o.get("stop_order_type") or "")
        if stop_type not in ("stop_loss_order", "take_profit_order"):
            continue
        sym = str(o.get("symbol") or o.get("product_symbol") or (o.get("product") or {}).get("symbol") or "")
        if sym:
            out.add(sym)
    return out


async def _open_live_algo_symbols(db, account) -> set[str]:
    if db is None or account is None:
        return set()
    owner_key = owner_key_for(account)
    rows = (
        await db.execute(
            select(AlgoTradeCycle.call_symbol, AlgoTradeCycle.put_symbol).where(
                AlgoTradeCycle.owner_key == owner_key,
                AlgoTradeCycle.mode == "live",
                AlgoTradeCycle.status == "open",
            )
        )
    ).all()
    syms: set[str] = set()
    for call_sym, put_sym in rows:
        if call_sym:
            syms.add(call_sym)
        if put_sym:
            syms.add(put_sym)
    return syms


def default_50_sl_tp_groups(
    positions: list[dict],
    open_orders: list[dict],
    algo_symbols: set[str],
) -> list[dict]:
    """Compute default 50% SL / 50% TP guards for open positions without exchange or algo SL/TP.

    Matching Call + Put legs sharing (underlying, strike, expiry, side) are grouped so a short
    straddle closes both legs together at combined +/-50% of total entry credit.
    """
    stop_syms = _symbols_with_exchange_stops(open_orders)
    unprotected = [
        p
        for p in positions
        if p.get("symbol")
        and p["symbol"] not in stop_syms
        and p["symbol"] not in algo_symbols
    ]
    if not unprotected:
        return []

    buckets: dict[str, dict[str, Any]] = {}
    singles: list[dict] = []
    for p in unprotected:
        sym = str(p.get("symbol") or "")
        m = _OPTION_SYM_RE.match(sym)
        if not m:
            singles.append(p)
            continue
        kind, underlying, strike, expiry = m.groups()
        side = str(p.get("side") or ("short" if _num(p.get("size")) < 0 else "long"))
        key = f"{underlying}-{strike}-{expiry}-{side}"
        b = buckets.setdefault(key, {"label": f"{underlying}-{strike}-{expiry}", "side": side, "call": None, "put": None, "rest": []})
        if kind == "C" and b["call"] is None:
            b["call"] = p
        elif kind == "P" and b["put"] is None:
            b["put"] = p
        else:
            b["rest"].append(p)

    groups: list[dict] = []

    def _entry(key: str, label: str, legs: list[dict], kind: str) -> None:
        entry_notional = sum(
            _num(leg.get("entry_price")) * abs(_num(leg.get("size"))) * _num(leg.get("contract_value"), 0.001)
            for leg in legs
        )
        if entry_notional <= 0:
            return
        upnl_mark = sum(_num(leg.get("unrealized_pnl_usd")) for leg in legs)
        upnl_real = sum(
            _num(leg.get("realizable_pnl_usd")) if leg.get("realizable_pnl_usd") is not None else _num(leg.get("unrealized_pnl_usd"))
            for leg in legs
        )
        sl_usd = -round(0.50 * entry_notional, 2)
        tp_usd = round(0.50 * entry_notional, 2)
        groups.append(
            {
                "key": key,
                "label": label,
                "kind": kind,
                "symbols": [str(leg.get("symbol") or "") for leg in legs],
                "entry_notional_usd": round(entry_notional, 2),
                "sl_usd": sl_usd,
                "tp_usd": tp_usd,
                "upnl_usd": round(upnl_mark, 4),
                "realizable_pnl_usd": round(upnl_real, 4),
                "legs": legs,
            }
        )

    for key, b in buckets.items():
        if b["call"] is not None and b["put"] is not None:
            _entry(f"straddle:{key}", b["label"], [b["call"], b["put"]], "straddle")
        else:
            if b["call"] is not None:
                singles.append(b["call"])
            if b["put"] is not None:
                singles.append(b["put"])
        singles.extend(b["rest"])

    for p in singles:
        sym = str(p.get("symbol") or "")
        _entry(f"single:{sym}", sym, [p], "single")
    return groups


def serialize_default_sl_tp(groups: list[dict]) -> list[dict]:
    return [{k: v for k, v in g.items() if k != "legs"} for g in groups]


async def check_default_50_sl_tp(
    db,
    account,
    positions: list[dict],
    client: DeltaClient,
) -> dict | None:
    """Enforce default 50% SL / 50% TP on any open position lacking exchange or algo SL/TP, if the user turned it on."""
    if not positions or not getattr(account, "default_sl_tp_enabled", False):
        return None
    if getattr(account, "trading_mode", CLOSE_ONLY) == READ_ONLY:
        return None
    algo_symbols = await _open_live_algo_symbols(db, account)
    if all(p.get("symbol") in algo_symbols for p in positions):
        return None  # algos own every leg: leave the open-orders quota for their stops
    open_orders = await client.open_orders()
    groups = default_50_sl_tp_groups(positions, open_orders, algo_symbols)
    if not groups:
        return None

    for grp in groups:
        sl_eval = min(grp["upnl_usd"], grp["realizable_pnl_usd"])
        tp_eval = max(grp["upnl_usd"], grp["realizable_pnl_usd"]) if grp["kind"] == "single" else grp["realizable_pnl_usd"]
        hit_sl = sl_eval <= grp["sl_usd"]
        hit_tp = tp_eval >= grp["tp_usd"] and grp["upnl_usd"] >= grp["tp_usd"]
        if not (hit_sl or hit_tp):
            continue
        reason_label = "DEFAULT 50% SL HIT" if hit_sl else "DEFAULT 50% TP HIT"
        trigger_pnl = sl_eval if hit_sl else grp["upnl_usd"]
        limit_val = grp["sl_usd"] if hit_sl else grp["tp_usd"]
        reason_text = (
            f"{grp['label']}: P&L ${trigger_pnl:.2f} hit default 50% "
            f"{'SL' if hit_sl else 'TP'} (${limit_val:+.2f} on ${grp['entry_notional_usd']:.2f} entry)."
        )
        logger.warning("Default 50%% SL/TP triggered for user_id=%s: %s", account.id, reason_text)
        submitted = await close_all_active_positions(client, grp["legs"])
        account.balance_protection_last_triggered_at = datetime.now(UTC)
        account.balance_protection_last_reason = reason_text[:500]
        record_exit_reason(db, account, submitted, reason_text)
        await db.flush()
        est_fees = round(_estimate_positions_roundtrip_fee_usd(grp["legs"]), 2)
        fire_action_email(
            account,
            event_type=reason_label,
            title=f"{grp['label']} · {reason_label.title()}",
            subtitle=reason_text,
            mode="LIVE",
            pnl_usd=round(trigger_pnl, 2),
            fees_usd=est_fees,
            floor_pnl_usd=grp["sl_usd"],
            positions=grp["legs"],
            details={
                "Group": grp["label"],
                "Legs": ", ".join(grp["symbols"]),
                "Entry Notional / Credit": f"${grp['entry_notional_usd']:.2f}",
                "Default SL (50%)": f"${grp['sl_usd']:+.2f}",
                "Default TP (50%)": f"${grp['tp_usd']:+.2f}",
                "Close Orders Submitted": str(len(submitted)),
            },
        )
        return {"triggered": reason_label, "reason": reason_text, "closed": len(submitted)}
    return None


async def check_account_balance_protection(
    db,
    account,
    *,
    positions_raw: list[dict] | None = None,
) -> dict | None:
    """Lightweight worker check for a single user's active positions against balance protection & default 50% SL/TP."""
    if account is None or not account.delta_key_encrypted:
        return None
    if getattr(account, "trading_mode", CLOSE_ONLY) == READ_ONLY:
        return None  # strict read-only: app-managed exits cannot execute (surfaced as PROTECTION DEGRADED)
    creds = resolve_user_delta_credentials(account)
    if creds is None:
        return None
    client = DeltaClient(*creds, permission=permission_for(account))
    if positions_raw is None:
        positions_raw = await client.margined_positions()
    has_open = any(_num(p.get("size")) != 0 for p in positions_raw)
    if not has_open:
        await _reset_protection_trail_state(db, account)
        return None
    subscribe_market_symbols(
        p.get("product_symbol") or (p.get("product") or {}).get("symbol") or ""
        for p in positions_raw
        if _num(p.get("size")) != 0
    )
    tickers = await _option_tickers_for_positions(positions_raw)
    ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
    positions = _enrich_positions(positions_raw, ticker_by_symbol)
    await _attach_realizable_exit(positions)
    await _attach_position_entry_meta(db, account, positions, client)

    bp_on = bool(
        getattr(account, "balance_protection_enabled", False)
        or getattr(account, "balance_protection_breakeven_enabled", False)
        or getattr(account, "balance_protection_trailing_enabled", False)
    )
    if bp_on:
        res = await evaluate_balance_protection(db, account, positions, client)
        if res is not None:
            return res
    return await check_default_50_sl_tp(db, account, positions, client)


async def _attach_realizable_exit(positions: list[dict]) -> None:
    """Set realizable_pnl_usd: P&L if closed now by market order, walking the live L2 book for our size."""
    books = await asyncio.gather(
        *(public_l2_orderbook(p["symbol"]) for p in positions), return_exceptions=True
    )
    for pos, book in zip(positions, books, strict=True):
        if isinstance(book, BaseException):
            continue  # incl. public 429: fall back to quoted P&L rather than pausing this account's protection
        exit_px = book_exit_price(_num(pos.get("size")), book)
        if exit_px is not None:
            pnl = _mark_pnl(_num(pos.get("entry_price")), exit_px, _num(pos.get("size")), _num(pos.get("contract_value"), 0.001))
            pos["realizable_pnl_usd"] = round(_to_usd(pnl, pos.get("settlement_asset") or "USD"), 4)


async def active_trades(account, db=None) -> dict:
    client = require_delta_client(account)
    positions_raw, orders_raw, btc_tickers, xaut_tickers, xaut_spot = await asyncio.gather(
        client.margined_positions(),
        client.open_orders(),
        public_btc_option_tickers(),
        public_option_tickers("XAUT"),
        public_xaut_spot(),
    )
    tickers = [*btc_tickers, *xaut_tickers]
    ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
    positions = _enrich_positions(positions_raw, ticker_by_symbol)
    await _attach_position_entry_meta(db, account, positions, client)
    protection_event = None  # enforced only by the protection service (locked, book-aware); never by a GET
    if db is not None and positions:
        await capture_active_snapshot(db, account)
    orders = []
    for o in orders_raw:
        product = o.get("product") or {}
        orders.append(
            {
                "id": o.get("id"),
                "product_id": o.get("product_id") or product.get("id"),
                "symbol": o.get("product_symbol") or product.get("symbol") or "",
                "side": o.get("side"),
                "order_type": o.get("order_type"),
                "stop_order_type": o.get("stop_order_type"),
                "state": o.get("state"),
                "size": o.get("size"),
                "unfilled_size": o.get("unfilled_size"),
                "limit_price": _num(o.get("limit_price")) if o.get("limit_price") is not None else None,
                "stop_price": _num(o.get("stop_price")) if o.get("stop_price") is not None else None,
                "reduce_only": bool(o.get("reduce_only", False)),
                "created_at": o.get("created_at"),
            }
        )
    spot = next((_num(t.get("spot_price")) for t in btc_tickers if t.get("spot_price")), None)
    if spot is None:
        spot = await public_btc_spot()
    be_on = bool(getattr(account, "balance_protection_breakeven_enabled", False))
    est_fees = round(_estimate_positions_roundtrip_fee_usd(positions), 2) if positions else 0.0
    locked = getattr(account, "balance_protection_locked_floor_usd", None)
    be_floor = round(float(locked), 2) if (be_on and locked is not None) else (est_fees if (be_on and positions) else None)
    default_sl_tp = []
    if positions and getattr(account, "default_sl_tp_enabled", False):
        algo_symbols = await _open_live_algo_symbols(db, account)
        default_sl_tp = serialize_default_sl_tp(default_50_sl_tp_groups(positions, orders, algo_symbols))
    return {
        "inr_per_usd": INR_PER_USD,
        "btc_spot_usd": round(spot, 2) if spot is not None else None,
        "xaut_spot_usd": round(xaut_spot, 2) if xaut_spot is not None else None,
        "positions": positions,
        "open_orders": orders,
        "balance_protection_triggered": protection_event,
        "estimated_fees_usd": est_fees,
        "breakeven_active": be_on and bool(positions),
        "breakeven_floor_usd": be_floor,
        "default_sl_tp": default_sl_tp,
    }


async def trade_history(
    account,
    *,
    start_date: date | None = None,
    end_date: date | None = None,
    symbol: str | None = None,
    side: str | None = None,
    contract_type: str | None = None,
    db=None,
) -> dict:
    client = require_delta_client(account)
    start_us = int(datetime.combine(start_date, time.min, IST).timestamp() * 1_000_000) if start_date else None
    end_us = int(datetime.combine(end_date, time.max, IST).timestamp() * 1_000_000) if end_date else None
    fills_raw, orders_raw = await asyncio.gather(
        client.all_recent_fills(max_pages=10, start_time_us=start_us, end_time_us=end_us),
        client.all_order_history(max_pages=15),
    )
    sym_filter = symbol.strip().upper() if symbol else None

    orders = []
    realized_gross = realized_net = fees_from_orders = 0.0
    wins = losses = 0
    for o in orders_raw:
        row = _order_to_trade_row(o)
        if not row:
            continue
        if sym_filter and sym_filter not in row["symbol"].upper():
            continue
        if side and row["side"] != side.lower():
            continue
        if contract_type and row["contract_type"] != contract_type:
            continue
        if start_date and row["date_ist"] and row["date_ist"] < start_date.isoformat():
            continue
        if end_date and row["date_ist"] and row["date_ist"] > end_date.isoformat():
            continue
        realized_gross += row["gross_pnl_usd"]
        realized_net += row["net_pnl_usd"]
        fees_from_orders += row["fees_usd"]
        if row["gross_pnl_usd"] != 0:
            if row["net_pnl_usd"] > 0:
                wins += 1
            elif row["net_pnl_usd"] < 0:
                losses += 1
        orders.append(
            {
                "id": o.get("id"),
                "symbol": row["symbol"],
                "contract_type": row["contract_type"],
                "side": row["side"],
                "order_type": row["order_type"],
                "stop_order_type": row["stop_order_type"],
                "stop_price": row["stop_price"],
                "filled": row["filled"],
                "state": o.get("state"),
                "size": row["size"],
                "limit_price": _num(o.get("limit_price")) if o.get("limit_price") is not None else None,
                "average_fill_price": row["fill_price"],
                "cashflow_usd": row["cashflow_usd"],
                "gross_pnl_usd": row["gross_pnl_usd"],
                "fees_usd": row["fees_usd"],
                "net_pnl_usd": row["net_pnl_usd"],
                "source": row["source"],
                "created_at": row["time_ist"],
            }
        )

    fills = []
    fill_fees_sum = 0.0
    for f in fills_raw:
        product = f.get("product") or {}
        fsym = str(f.get("product_symbol") or product.get("symbol") or "")
        fside = str(f.get("side") or "").lower()
        fctype = str(product.get("contract_type") or f.get("contract_type") or "")
        if sym_filter and sym_filter not in fsym.upper():
            continue
        if side and fside != side.lower():
            continue
        if contract_type and fctype != contract_type:
            continue
        dt = _parse_iso_dt(f.get("created_at"))
        fee = _num(f.get("commission"))
        fill_fees_sum += fee
        fills.append(
            {
                "id": f.get("id"),
                "order_id": f.get("order_id"),
                "symbol": fsym,
                "contract_type": fctype,
                "side": fside,
                "size": f.get("size"),
                "price": _num(f.get("price")),
                "role": f.get("role"),
                "fee_usd": round(fee, 6),
                "fill_type": f.get("fill_type"),
                "created_at": dt.astimezone(IST).isoformat() if dt else f.get("created_at"),
            }
        )

    return {
        "inr_per_usd": INR_PER_USD,
        "summary": {
            "fills_count": len(fills),
            "orders_count": len(orders),
            "realized_pnl_usd": round(realized_gross, 2),
            "total_fees_usd": round(fees_from_orders or fill_fees_sum, 2),
            "net_pnl_usd": round(realized_net, 2),
            "wins": wins,
            "losses": losses,
        },
        "fills": fills,
        "orders": orders,
        "exit_reasons": await exit_reasons(db, account),
    }


async def send_active_trade_ai_email(account, db) -> dict:
    """Manually trigger an AI-enriched analysis email for the account's currently open Delta positions."""
    from app.services.email_notifications import _detect_asset, send_action_email

    data = await active_trades(account, db=db)
    positions = data.get("positions") or []
    if not positions:
        raise HTTPException(status_code=400, detail="No open active positions found to analyze.")
    upnl = round(sum(float(p.get("unrealized_pnl_usd") or 0) for p in positions), 2)
    fees = _estimate_positions_roundtrip_fee_usd(positions)
    asset = _detect_asset(positions)
    if asset in {"XAUT", "XAUUSD"}:
        spot = next((_num(p.get("spot_price")) for p in positions if p.get("spot_price")), None) or data.get("xaut_spot_usd")
    elif asset == "BTC":
        spot = next((_num(p.get("spot_price")) for p in positions if p.get("spot_price")), None) or data.get("btc_spot_usd")
    else:
        spot = data.get("btc_spot_usd")

    bp_on = bool(getattr(account, "balance_protection_enabled", False))
    bp_raw = float(getattr(account, "balance_protection_max_loss_usd", 0) or 0)
    bp_unit = getattr(account, "balance_protection_max_loss_unit", "usd") or "usd"
    if bp_unit == "percent":
        day_cap = float((data.get("account") or {}).get("total_balance_usd") or 0)
        bp_loss = round(day_cap * (bp_raw / 100.0), 2) if day_cap > 0 else 0.0
    else:
        bp_loss = bp_raw
    locked_floor = getattr(account, "balance_protection_locked_floor_usd", None)
    active_floor = float(locked_floor) if locked_floor is not None else (-abs(bp_loss) if (bp_on and bp_loss > 0) else None)

    entry_ist = next((p.get("entry_time_ist") for p in positions if p.get("entry_time_ist")), None)
    entry_utc_raw = next((p.get("entry_time_utc") for p in positions if p.get("entry_time_utc")), None)
    dur_lbl = None
    if entry_utc_raw:
        dt_e = _parse_iso_dt(entry_utc_raw)
        if dt_e is not None:
            mins = max(1, int((datetime.now(UTC) - (dt_e if dt_e.tzinfo else dt_e.replace(tzinfo=UTC))).total_seconds() // 60))
            dur_lbl = f"{mins // 60}h {mins % 60}m" if mins >= 60 else f"{mins}m"
    valid_entry_spot = next(
        (
            float(p["entry_spot_usd"])
            for p in positions
            if p.get("entry_spot_usd") and not (asset in {"XAUT", "XAUUSD"} and float(p["entry_spot_usd"]) >= 15000.0)
        ),
        None,
    )
    det: dict[str, Any] = {
        "Open Legs": ", ".join(p["symbol"] for p in positions),
        "Entry Spot": f"${valid_entry_spot:,.2f}" if valid_entry_spot else "—",
        "Expiry Left": positions[0].get("expiry_remaining") or "—",
        "Entry Time (IST)": entry_ist or "—",
        "Holding Duration": dur_lbl or "—",
        "Hard Stop Loss": f"-${bp_loss:.2f}" if (bp_on and bp_loss > 0) else "Disabled",
    }
    if asset in {"BTC & XAUT", "PORTFOLIO"} and data.get("btc_spot_usd") and data.get("xaut_spot_usd"):
        det["_spot_label"] = "BTC / XAUT Spot"
        det["_spot_summary"] = f"${data['btc_spot_usd']:,.0f} / ${data['xaut_spot_usd']:,.0f}"
        det["Market Spots"] = f"BTC ${data['btc_spot_usd']:,.2f} · XAUT ${data['xaut_spot_usd']:,.2f}"
    if getattr(account, "balance_protection_breakeven_enabled", False):
        det["Breakeven Lock"] = f"At {account.balance_protection_breakeven_activation_usd} -> +${account.balance_protection_breakeven_profit_usd or '1'} buffer"
    if getattr(account, "balance_protection_trailing_enabled", False):
        det["Trailing SL"] = f"At {account.balance_protection_trail_activation_usd} · Trail offset {account.balance_protection_trail_offset_usd}"
    if locked_floor is not None:
        det["Locked Floor"] = f"+${float(locked_floor):.2f}" if float(locked_floor) >= 0 else f"-${abs(float(locked_floor)):.2f}"

    sent = await send_action_email(
        account,
        event_type="ACTIVE POSITION BRIEF",
        title=f"Position brief · {', '.join(p['symbol'] for p in positions[:2])}",
        subtitle=f"On-demand AI analysis for {len(positions)} active position(s) on Delta Exchange India.",
        mode="LIVE",
        pnl_usd=upnl,
        fees_usd=fees,
        peak_pnl_usd=round(max(0.0, upnl), 2),
        floor_pnl_usd=active_floor,
        spot_usd=spot,
        positions=positions,
        details=det,
        raise_on_error=True,
    )
    if not sent:
        raise HTTPException(status_code=400, detail="SMTP email is not configured in Profile Settings.")
    return {
        "sent": True,
        "positions_count": len(positions),
        "unrealized_pnl_usd": upnl,
    }
