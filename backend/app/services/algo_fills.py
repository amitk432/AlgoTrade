"""Reconcile short-option cycles against exchange fills, including manual leg exits."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from json import dumps, loads

from app.services.finance_math import (
    DEFAULT_BTC_OPTION_CONTRACT_VALUE,
    option_fee_per_btc,
)
from app.services.lot_balancer import expected_leg_lots


def _utc(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def reconcile_fills(cycle, fills, *, allow_manual=True, settlements=None):
    """Return complete accounting only if both entry IDs and exit quantities are supported by fills.

    An untagged exit may be attributed only when the interval has no other entry orders
    for that symbol and the total closing quantity exactly matches the cycle.
    `settlements` maps an expired symbol to (payoff price, settlement time); lots never bought back are closed there.
    """
    orders = loads(cycle.orders_json or "[]")
    order_uids = {str(o["order_id"]): o["order_uid"] for o in orders if o.get("order_id") and o.get("order_uid")}
    symbols = (cycle.call_symbol, cycle.put_symbol)
    start = _utc(cycle.entry_time_utc) - timedelta(seconds=5)
    end = (
        _utc(cycle.exit_time_utc) + timedelta(seconds=5)
        if cycle.exit_time_utc
        else datetime.now(UTC)
    )
    records = []
    gross = fees = entry_premium = exit_premium = Decimal(0)
    exit_stamp = start
    try:
        for symbol in symbols:
            entries = {
                str(o["order_id"])
                for o in orders
                if o.get("action") == "ENTRY"
                and o.get("symbol") == symbol
                and o.get("order_id")
            }
            exits = {
                str(o["order_id"])
                for o in orders
                if o.get("action") == "EXIT"
                and o.get("symbol") == symbol
                and o.get("order_id")
            }
            if not entries:
                return None
            rows = {
                str(f["id"]): f
                for f in fills
                if f.get("id")
                and (f.get("product_symbol") or (f.get("product") or {}).get("symbol"))
                == symbol
                and start <= _utc(f["created_at"]) <= end
            }.values()
            entry = [
                f
                for f in rows
                if str(f.get("order_id")) in entries and f["side"] == "sell"
            ]
            tagged = [
                f
                for f in rows
                if str(f.get("order_id")) in exits and f["side"] == "buy"
            ]
            lots = Decimal(expected_leg_lots(cycle, symbol))  # legs differ when lots are balanced

            def quantity(items):
                return sum((Decimal(str(f["size"])) for f in items), Decimal(0))

            if lots <= 0 or quantity(entry) != lots:
                return None
            if quantity(tagged) == lots:
                closing = tagged
            else:
                if not allow_manual:
                    return None
                # Manual fills are safe to associate only for an isolated symbol interval.
                if any(
                    f["side"] == "sell" and str(f.get("order_id")) not in entries
                    for f in rows
                ):
                    return None
                first_entry = min(_utc(f["created_at"]) for f in entry)
                closing = [
                    f
                    for f in rows
                    if f["side"] == "buy" and _utc(f["created_at"]) >= first_entry
                ]
                remaining = lots - quantity(closing)
                if remaining > 0 and symbol in (settlements or {}):
                    price, settled_at = settlements[symbol]
                    qty = float(remaining) * DEFAULT_BTC_OPTION_CONTRACT_VALUE
                    closing.append({
                        "id": None, "order_id": None, "side": "buy", "size": str(remaining), "price": str(price),
                        "commission": str(option_fee_per_btc(float(cycle.entry_spot_usd or 0), price) * qty),
                        "created_at": settled_at.isoformat(), "role": "settlement",
                    })
                if quantity(closing) != lots:
                    return None
            leg_value = Decimal(str(DEFAULT_BTC_OPTION_CONTRACT_VALUE))
            for action, group in (("ENTRY", entry), ("EXIT", closing)):
                notional = sum(
                    (Decimal(str(f["price"])) * Decimal(str(f["size"])) for f in group),
                    Decimal(0),
                )
                actual_fee = sum(
                    (Decimal(str(f["commission"])) for f in group), Decimal(0)
                )
                if not notional.is_finite() or not actual_fee.is_finite() or notional < 0:
                    return None
                fees += actual_fee
                gross += notional * leg_value * (1 if action == "ENTRY" else -1)
                if action == "ENTRY":
                    entry_premium += notional / lots
                else:
                    exit_premium += notional / lots
                    exit_stamp = max(
                        exit_stamp, *(_utc(f["created_at"]) for f in group)
                    )
                for f in group:
                    records.append(
                        {
                            "action": action,
                            "leg": "CALL" if symbol == symbols[0] else "PUT",
                            "symbol": symbol,
                            "order_id": f["order_id"],
                            "order_uid": order_uids.get(str(f["order_id"])),
                            "fill_id": f["id"],
                            "side": f["side"],
                            "size": float(f["size"]),
                            "price": float(f["price"]),
                            "commission": float(f["commission"]),
                            "status": "filled",
                            "time_utc": f["created_at"],
                            "role": f.get("role"),
                        }
                    )
    except (KeyError, TypeError, ValueError, InvalidOperation):
        return None
    return {
        "gross": float(gross),
        "fees": float(fees),
        "net": float(gross - fees),
        "entry": float(entry_premium),
        "exit": float(exit_premium),
        "orders": records,
        "exit_time": exit_stamp,
    }


def apply_reconciliation(cycle, result):
    cycle.gross_pnl_usd = result["gross"]
    cycle.fees_usd = result["fees"]
    cycle.net_pnl_usd = result["net"]
    cycle.entry_combined_premium_usd = result["entry"]
    cycle.exit_combined_premium_usd = result["exit"]
    cycle.exit_time_utc = result["exit_time"]
    cycle.orders_json = dumps(result["orders"])
    if cycle.starting_capital_usd and cycle.starting_capital_usd > 0:
        cycle.capital_return_pct = round(
            100 * result["net"] / cycle.starting_capital_usd, 2
        )
