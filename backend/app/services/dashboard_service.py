"""Dashboard aggregation, persistent trade history sync."""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime, timedelta
from json import dumps
from typing import Any

import httpx
from fastapi import HTTPException
from sqlalchemy import desc, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.core.config import settings
from app.integrations.delta_exchange.client import (
    DeltaClient,
    public_btc_option_tickers,
    public_btc_spot,
    public_xaut_spot,
)
from app.models.algo_models import AlgoStrategy
from app.models.portfolio_models import ActiveTradeSnapshot, DeltaTradeRecord
from app.services import auth_service
from app.services.delta_credentials import resolve_user_delta_credentials
from app.services.portfolio_services import (
    IST,
    _enrich_positions,
    _num,
    _order_to_trade_row,
    _parse_iso_dt,
    _to_usd,
    owner_key_for,
)

logger = logging.getLogger(__name__)


async def sync_trade_records(db, account, orders_raw: list[dict]) -> int:
    """Persist closed/filled Delta Exchange orders into PostgreSQL for durable AI & analytics history."""
    if db is None or not orders_raw:
        return 0
    owner_key = owner_key_for(account)
    user_id = account.id if account is not None else None
    now_utc = datetime.now(UTC)
    rows: list[dict[str, Any]] = []
    for order in orders_raw:
        parsed = _order_to_trade_row(order)
        if not parsed:
            continue
        order_id = str(parsed.get("id") or "").strip()
        if not order_id:
            continue
        dt = _parse_iso_dt(order.get("created_at"))
        rows.append(
            {
                "owner_key": owner_key,
                "user_id": user_id,
                "delta_order_id": order_id,
                "symbol": parsed["symbol"][:64],
                "contract_type": parsed["contract_type"][:32],
                "side": parsed["side"][:16],
                "order_type": parsed["order_type"][:32],
                "source": str(parsed.get("source") or "")[:32],
                "state": str(parsed.get("state") or "closed")[:32],
                "size": _num(parsed.get("size")),
                "fill_price": parsed.get("fill_price") or None,
                "cashflow_usd": parsed.get("cashflow_usd"),
                "gross_pnl_usd": parsed.get("gross_pnl_usd"),
                "fees_usd": parsed.get("fees_usd"),
                "net_pnl_usd": parsed.get("net_pnl_usd"),
                "trade_time_utc": dt,
                "trade_date_ist": dt.astimezone(IST).date() if dt else None,
                "raw_json": dumps(parsed, default=str),
                "synced_at": now_utc,
            }
        )
    if not rows:
        return 0

    stmt = pg_insert(DeltaTradeRecord).values(rows)
    stmt = stmt.on_conflict_do_update(
        constraint="uq_delta_trade_owner_order",
        set_={
            "state": stmt.excluded.state,
            "fill_price": stmt.excluded.fill_price,
            "cashflow_usd": stmt.excluded.cashflow_usd,
            "gross_pnl_usd": stmt.excluded.gross_pnl_usd,
            "fees_usd": stmt.excluded.fees_usd,
            "net_pnl_usd": stmt.excluded.net_pnl_usd,
            "synced_at": now_utc,
        },
    )
    await db.execute(stmt)
    await db.flush()
    return len(rows)


async def _compute_sideways_status(db, owner_key: str, tickers: list[dict], spot: float | None) -> dict[str, Any]:
    """Estimate recent BTC sideways range and ATM straddle pricing from snapshots & live tickers."""
    since = datetime.now(UTC) - timedelta(hours=2)
    spots = list(
        (
            await db.scalars(
                select(ActiveTradeSnapshot.btc_spot_usd)
                .where(
                    ActiveTradeSnapshot.owner_key == owner_key,
                    ActiveTradeSnapshot.sampled_at >= since,
                    ActiveTradeSnapshot.btc_spot_usd.is_not(None),
                )
                .order_by(ActiveTradeSnapshot.sampled_at.desc())
                .limit(120)
            )
        ).all()
    )
    if spot is not None:
        spots.append(spot)
    valid_spots = [float(s) for s in spots if s and s > 0]
    spot_move_pct = 0.0
    if len(valid_spots) >= 2:
        hi, lo = max(valid_spots), min(valid_spots)
        avg = sum(valid_spots) / len(valid_spots)
        spot_move_pct = round(((hi - lo) / avg) * 100.0, 3) if avg > 0 else 0.0

    # Find nearest ATM Call & Put mark sum for sideways straddle readiness
    atm_straddle_mark = None
    atm_strike = None
    if spot and tickers:
        calls: dict[float, dict] = {}
        puts: dict[float, dict] = {}
        for t in tickers:
            sym = str(t.get("symbol") or "")
            strike = _num(t.get("strike_price"))
            if strike <= 0:
                continue
            if sym.startswith("C-"):
                calls[strike] = t
            elif sym.startswith("P-"):
                puts[strike] = t
        common = [k for k in calls if k in puts]
        if common:
            atm_strike = min(common, key=lambda k: abs(k - spot))
            c_mark = _num(calls[atm_strike].get("mark_price"))
            p_mark = _num(puts[atm_strike].get("mark_price"))
            if c_mark > 0 and p_mark > 0:
                atm_straddle_mark = round(c_mark + p_mark, 2)

    return {
        "btc_spot_usd": round(spot, 2) if spot else None,
        "recent_move_pct": spot_move_pct,
        "is_sideways": spot_move_pct <= 1.2,
        "atm_strike": atm_strike,
        "atm_straddle_mark_usd": atm_straddle_mark,
        "samples": len(valid_spots),
    }


async def get_dashboard_summary(db, account) -> dict[str, Any]:
    owner_key = owner_key_for(account)
    profile = auth_service.user_summary(account) if account is not None else auth_service.operator_virtual_profile()
    creds = resolve_user_delta_credentials(account)

    live_balance_usd: float | None = None
    available_balance_usd: float | None = None
    blocked_margin_usd: float | None = None
    positions: list[dict] = []
    delta_error: str | None = None
    tickers: list[dict] = []
    spot: float | None = None
    xaut_spot: float | None = None

    try:
        tickers, spot, xaut_spot = await asyncio.gather(
            public_btc_option_tickers(),
            public_btc_spot(),
            public_xaut_spot(),
        )
    except (httpx.HTTPError, HTTPException, ValueError, TypeError) as exc:
        logger.warning("Public market ticker fetch failed in dashboard: %s", exc)

    if creds is not None:
        client = DeltaClient(*creds)
        try:
            balances_raw, positions_raw, orders_raw = await asyncio.gather(
                client.wallet_balances(),
                client.margined_positions(),
                client.all_order_history(max_pages=15),
            )
            live_balance_usd = round(
                sum(_to_usd(_num(b.get("balance")), str(b.get("asset_symbol") or "USD")) for b in balances_raw),
                2,
            )
            available_balance_usd = round(
                sum(_to_usd(_num(b.get("available_balance")), str(b.get("asset_symbol") or "USD")) for b in balances_raw),
                2,
            )
            blocked_margin_usd = round(
                sum(
                    _to_usd(_num(b.get("order_margin")) + _num(b.get("position_margin")), str(b.get("asset_symbol") or "USD"))
                    for b in balances_raw
                ),
                2,
            )
            ticker_by_symbol = {t["symbol"]: t for t in tickers if t.get("symbol")}
            positions = _enrich_positions(positions_raw, ticker_by_symbol)
            await sync_trade_records(db, account, orders_raw)
        except HTTPException as exc:
            delta_error = str(exc.detail)
        except (httpx.HTTPError, ValueError, TypeError, KeyError) as exc:
            delta_error = str(exc)

    # Totals over the whole saved history; only the 15 rows shown are loaded.
    # A trade counts as closed once it has realized P&L (opening orders have $0 gross).
    gross = func.coalesce(DeltaTradeRecord.gross_pnl_usd, 0.0)
    total_saved_trades, wins, losses, gross_sum, fees_sum = (
        await db.execute(
            select(
                func.count(),
                func.count().filter(gross > 1e-6),
                func.count().filter(gross < -1e-6),
                func.coalesce(func.sum(gross), 0.0),
                func.coalesce(func.sum(DeltaTradeRecord.fees_usd), 0.0),
            ).where(DeltaTradeRecord.owner_key == owner_key)
        )
    ).one()
    recent_trades = (
        await db.scalars(
            select(DeltaTradeRecord)
            .where(DeltaTradeRecord.owner_key == owner_key)
            .order_by(desc(DeltaTradeRecord.trade_time_utc), desc(DeltaTradeRecord.id))
            .limit(15)
        )
    ).all()
    gross_pnl_saved = round(gross_sum, 2)
    fees_saved = round(fees_sum, 2)
    net_pnl_saved = round(gross_pnl_saved - fees_saved, 2)
    win_rate = round((wins / (wins + losses)) * 100.0, 2) if (wins + losses) > 0 else None

    algos = list(
        (
            await db.scalars(
                select(AlgoStrategy)
                .where(AlgoStrategy.owner_key == owner_key)
                .order_by(desc(AlgoStrategy.is_active), desc(AlgoStrategy.updated_at))
            )
        ).all()
    )
    active_algos = [a for a in algos if a.is_active]

    backtests_count = 0
    if settings.app_mode != "algo":
        from app.models.backtest_models import Backtest

        backtest_filter = Backtest.user_id == account.id if account is not None else Backtest.user_id.is_(None)
        backtests_count = int(
            await db.scalar(select(func.count(Backtest.id)).where(backtest_filter)) or 0
        )

    sideways = await _compute_sideways_status(db, owner_key, tickers, spot)
    unrealized_pnl_usd = round(sum(_num(p.get("unrealized_pnl_usd")) for p in positions), 2)

    return {
        "profile": profile,
        "delta_active": creds is not None and delta_error is None,
        "delta_error": delta_error,
        "account_snapshot": {
            "total_balance_usd": live_balance_usd,
            "available_balance_usd": available_balance_usd,
            "blocked_margin_usd": blocked_margin_usd,
            "unrealized_pnl_usd": unrealized_pnl_usd,
            "open_positions_count": len(positions),
            "xaut_spot_usd": round(xaut_spot, 2) if xaut_spot else None,
        },
        "active_positions": positions,
        "sideways_market": sideways,
        "trade_stats": {
            "total_saved_trades": total_saved_trades,
            "sampled_trades": wins + losses,
            "wins": wins,
            "losses": losses,
            "win_rate_pct": win_rate,
            "gross_pnl_usd": gross_pnl_saved,
            "fees_usd": fees_saved,
            "net_pnl_usd": net_pnl_saved,
            "recent_trades": [
                {
                    "symbol": t.symbol,
                    "contract_type": t.contract_type,
                    "side": t.side,
                    "size": t.size,
                    "fill_price": t.fill_price,
                    "gross_pnl_usd": t.gross_pnl_usd,
                    "fees_usd": t.fees_usd,
                    "net_pnl_usd": t.net_pnl_usd,
                    "trade_date_ist": t.trade_date_ist.isoformat() if t.trade_date_ist else None,
                }
                for t in recent_trades
            ],
        },
        "algo_summary": {
            "total_algos": len(algos),
            "active_algos": len(active_algos),
            "trailing_sl_active": any(a.trailing_sl_enabled for a in active_algos),
            "active_list": [
                {
                    "id": a.id,
                    "name": a.name,
                    "execution_mode": a.execution_mode,
                    "entry_time_ist": a.entry_time_ist,
                    "exit_time_ist": a.exit_time_ist,
                    "trailing_sl_enabled": a.trailing_sl_enabled,
                    "trailing_peak_pnl_usd": a.trailing_peak_pnl_usd,
                    "trailing_floor_pnl_usd": a.trailing_floor_pnl_usd,
                    "last_status": a.last_status,
                }
                for a in active_algos[:5]
            ],
        },
        "backtests_count": backtests_count,
    }
