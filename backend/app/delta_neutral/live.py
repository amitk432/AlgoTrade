"""Live IOC execution. An unresolved journal blocks all automatic retries."""
from copy import deepcopy
from dataclasses import replace
from uuid import uuid4

from app.db.database import sessions
from app.delta_neutral.engine import close_leg, open_leg, positive
from app.models.algo_models import AlgoTradeCycle
from app.services.algo_engine import (
    _filled_lots,
    _resolve_entry_fill,
    available_margin_usd,
    estimate_entry_margin,
)
from app.services.portfolio_services import _enrich_positions
from app.services.trading_permissions import LIVE, permission_for


async def persist_pending(algo, cycle, state, planned, at, target):
    """Independent committed journal survives a worker crash before outer transaction commit."""
    pending = {"delta_neutral": deepcopy(state), "pending": planned}
    async with sessions.begin() as tx:
        if cycle is None:
            row = AlgoTradeCycle(algo_id=algo.id, algo_name=algo.name, owner_key=algo.owner_key,
                                 mode="live", status="open", lots_per_leg=algo.lots_per_leg,
                                 entry_time_utc=at, exit_thresholds=pending,
                                 call_symbol=target["legs"].get("C", {}).get("symbol", ""),
                                 put_symbol=target["legs"].get("P", {}).get("symbol", ""))
            tx.add(row)
            await tx.flush()
            return row.id
        row = await tx.get(AlgoTradeCycle, cycle.id)
        row.exit_thresholds = pending
        return row.id


async def execute(db, algo, account, client, cycle, old, proposed, quotes, tickers, at):
    """Execute only changes between the evaluated and proposed states using actual fill prices."""
    if cycle and (cycle.exit_thresholds or {}).get("pending"):
        return cycle, None, "execution_uncertain"
    before = old["legs"] if old else {}
    after = proposed["legs"]
    closes = [side for side, leg in before.items() if side not in after or after[side]["symbol"] != leg["symbol"]]
    opens = [side for side, leg in after.items() if side not in before or before[side]["symbol"] != leg["symbol"]]
    if not closes and not opens:
        return cycle, proposed, "holding"
    if opens and (not algo.is_active or await permission_for(account)() != LIVE):
        return cycle, None, "live_permission_required"
    by_symbol = {t.get("symbol"): t for t in tickers}
    positions = _enrich_positions(await client.margined_positions(), by_symbol)
    sizes = {p["symbol"]: p["size"] for p in positions}
    if any(sizes.get(leg["symbol"]) != -algo.lots_per_leg for leg in before.values()):
        return cycle, None, "position_mismatch"
    if any(sizes.get(after[side]["symbol"], 0) for side in opens):
        return cycle, None, "position_conflict"
    order_rows = await client.open_orders()
    ids = {str(quotes[leg["symbol"]].product_id) for leg in list(before.values())+list(after.values()) if leg["symbol"] in quotes}
    if any(str(row.get("product_id")) in ids for row in order_rows):
        return cycle, None, "open_order_conflict"
    if opens:
        candidates = [by_symbol[after[side]["symbol"]] for side in opens]
        # Conservatively reserve the margin of both legs, even for a single replacement.
        first, second = candidates[0], candidates[-1]
        need = await estimate_entry_margin(algo, first, second, quotes[first["symbol"]].spot)
        if need > await available_margin_usd(client):
            return cycle, None, "insufficient_margin"
    actions = []
    for side in closes + opens:
        # A roll has the same side in both lists: close first, then open.
        closing = len(actions) < len(closes)
        leg = before[side] if closing else after[side]
        quote = quotes.get(leg["symbol"])
        if quote is None or not quote.product_id:
            return cycle, None, "missing_executable_quote"
        actions.append({"side": side, "symbol": quote.symbol, "product_id": quote.product_id,
                        "reduce_only": closing, "client_order_id": "dn"+uuid4().hex[:24],
                        "price": quote.ask if closing else quote.bid})
    baseline = deepcopy(old or proposed)
    if old is None:
        baseline["legs"] = {}
    cycle_id = await persist_pending(algo, cycle, baseline, actions, at, proposed)
    # Load the newly committed intent, or refresh a previously loaded cycle.
    cycle = await db.get(AlgoTradeCycle, cycle_id, populate_existing=True)
    actual = deepcopy(baseline)
    try:
        for action in actions:
            response = None
            try:
                response = await client.place_order({
                    "product_id": action["product_id"], "side": "buy" if action["reduce_only"] else "sell",
                    "size": algo.lots_per_leg, "order_type": "limit_order", "time_in_force": "ioc",
                    "limit_price": str(action["price"]), "reduce_only": action["reduce_only"],
                    "client_order_id": action["client_order_id"],
                })
            except Exception as exc:  # noqa: BLE001 - any failure is resolved by order lookup below
                response = exc
            response = await _resolve_entry_fill(client, response, action["client_order_id"], algo.lots_per_leg)
            action["filled_lots"] = _filled_lots(response, algo.lots_per_leg)
            action["order_id"] = response.get("id") if isinstance(response, dict) else None
            action["fill_price"] = response.get("average_fill_price") if isinstance(response, dict) else None
            async with sessions.begin() as tx:
                journal = await tx.get(AlgoTradeCycle, cycle_id)
                journal.exit_thresholds = {"delta_neutral": deepcopy(actual), "pending": deepcopy(actions)}
            if action["filled_lots"] != algo.lots_per_leg:
                return cycle, None, "execution_uncertain"
            price = positive(response.get("average_fill_price"))
            if price is None:
                return cycle, None, "execution_uncertain"
            q = quotes[action["symbol"]]
            side = action["side"]
            if action["reduce_only"]:
                close_leg(actual, side, replace(q, ask=price), algo.lots_per_leg, at,
                          proposed["events"][-1]["reason"])
            else:
                actual["legs"][side] = open_leg(replace(q, bid=price), algo.lots_per_leg, at, after[side]["method"])
        if old is None:
            actual["initial_credit_usd"] = sum(leg["entry"] * leg["contract_value"] * algo.lots_per_leg
                                               for leg in actual["legs"].values())
        actual["armed"] = proposed["armed"]
        if after:
            from app.delta_neutral.engine import close_value
            gross, fees = actual["booked_gross"], actual["booked_fees"]
            for leg in actual["legs"].values():
                g, f = close_value(leg, quotes[leg["symbol"]], algo.lots_per_leg)
                gross += g
                fees += f
            actual.update(gross=gross, fees=fees, net=gross-fees)
        return cycle, actual, "executed"
    except Exception:  # noqa: BLE001 - mark uncertain rather than crashing mid-execution journal
        return cycle, None, "execution_uncertain"
