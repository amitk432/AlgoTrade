"""Worker and historical adapters for the shared strategy."""
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from json import dumps

from sqlalchemy import desc, select

from app.delta_neutral.engine import (
    IST,
    chain,
    enter,
    next_expiry,
    resolve_expiry,
    step,
)
from app.integrations.delta_exchange.client import public_option_tickers
from app.models.algo_models import AlgoTradeCycle


async def evaluate(db, algo, account, *, force_check=False):
    now = datetime.now(UTC)
    local = now.astimezone(IST)
    day = local.date().isoformat()
    cycle = await db.scalar(select(AlgoTradeCycle).where(
        AlgoTradeCycle.algo_id == algo.id, AlgoTradeCycle.status.in_(("open", "paper"))
    ).order_by(desc(AlgoTradeCycle.id)).limit(1))

    def report(status, message):
        algo.last_status, algo.last_message, algo.last_run_at = status, message, now
        return {"status": status, "message": message}

    live = (cycle.mode if cycle else algo.execution_mode) == "live"
    client = None
    if live:
        from app.services.portfolio_services import require_delta_client
        if cycle and (cycle.exit_thresholds or {}).get("pending"):
            algo.is_active = False
            return report("execution_uncertain", "Review the committed order IDs and actual exchange positions before further execution.")
        client = require_delta_client(account)
    if cycle is None:
        minutes = local.hour * 60 + local.minute
        hh, mm = map(int, algo.entry_time_ist.split(":"))
        if not algo.is_active or algo.last_entered_date_ist == day or not 0 <= minutes - hh * 60 - mm <= 5:
            return report("waiting_window", "Waiting for today's scheduled entry.")
    tickers = await public_option_tickers(algo.symbol)
    existing_state = (cycle.exit_thresholds or {}).get("delta_neutral") if cycle else None
    expiry = datetime.fromisoformat(existing_state["expiry"]) if existing_state else next_expiry(algo.symbol, now)
    quotes = chain(tickers, algo.symbol, now, expiry)
    if cycle is None:
        state = enter(quotes, algo.lots_per_leg, now)
        if not state:
            return report("missing_quotes", "No eligible same-day pair with observed prices.")
        call, put = state["legs"]["C"], state["legs"]["P"]
        cycle = AlgoTradeCycle(algo_id=algo.id, algo_name=algo.name, owner_key=algo.owner_key,
                               mode="paper", status="open", lots_per_leg=algo.lots_per_leg,
                               call_symbol=call["symbol"], put_symbol=put["symbol"], entry_time_utc=now,
                               entry_spot_usd=call["spot"], entry_combined_premium_usd=call["entry"]+put["entry"],
                               exit_thresholds={"delta_neutral": state})
        if live:
            from app.delta_neutral.live import execute
            cycle, actual, outcome = await execute(db, algo, account, client, None, None, state, quotes, tickers, now)
            if actual is None:
                if outcome == "execution_uncertain":
                    algo.is_active = False
                return report(outcome, outcome.replace("_", " ").capitalize())
            state = actual
            cycle.exit_thresholds = {"delta_neutral": state}
            cycle.call_symbol = state["legs"]["C"]["symbol"]
            cycle.put_symbol = state["legs"]["P"]["symbol"]
        else:
            db.add(cycle)
        algo.last_entered_date_ist = day
        algo.total_runs += 1
        return report("entered", "Same-day short call and put entered.")
    state = deepcopy((cycle.exit_thresholds or {}).get("delta_neutral"))
    if not state:
        return report("review_required", "Cycle state is missing.")
    old = deepcopy(state)
    status = step(state, quotes, cycle.lots_per_leg, now, algo.combined_stop_loss_usd,
                  stop_unit=algo.combined_sl_unit,
                  target=algo.combined_take_profit_usd if algo.combined_tp_unit == "percent" else 0,
                  target_unit=algo.combined_tp_unit, permit_roll=algo.is_active)
    if live and status in ("rolled", "closed"):
        from app.delta_neutral.live import execute
        cycle, actual, outcome = await execute(db, algo, account, client, cycle, old, state, quotes, tickers, now)
        if actual is None:
            if outcome == "execution_uncertain":
                algo.is_active = False
            return report(outcome, outcome.replace("_", " ").capitalize())
        state = actual
    cycle.exit_thresholds = {"delta_neutral": state}
    cycle.orders_json = dumps(state["events"])
    for side, field in (("C", "call_symbol"), ("P", "put_symbol")):
        if side in state["legs"]:
            setattr(cycle, field, state["legs"][side]["symbol"])
    cycle.gross_pnl_usd = state["booked_gross"] if status == "closed" else state.get("gross", state["booked_gross"])
    cycle.fees_usd = state["booked_fees"] if status == "closed" else state.get("fees", state["booked_fees"])
    cycle.net_pnl_usd = cycle.gross_pnl_usd - cycle.fees_usd
    if status == "closed":
        cycle.status = "closed"
        cycle.exit_time_utc = now
        cycle.close_reason = state["events"][-1]["reason"]
        algo.total_pnl_usd += cycle.net_pnl_usd
    return report(status, status.replace("_", " ").capitalize())


def summarize_sessions(sessions):
    closed = [s for s in sessions if not s["legs"]]
    return {"sessions": sessions, "closed_sessions": len(closed),
            "incomplete_sessions": len(sessions)-len(closed),
            "net_pnl_usd": sum(s["booked_gross"]-s["booked_fees"] for s in closed),
            "rolls": sum(e["reason"] == "premium_3x" for s in sessions for e in s["events"])}


def replay(snapshots, asset, lots, stop_loss, *, target=0., stop_unit="usd", target_unit="usd",
           expiry=None, expiry_mode: str = "daily", target_delta: float = 0.25, roll_ratio: float = 3.0,
           max_delta_diff: float = 0.03):
    state = None
    sessions = []
    session_expiry = expiry
    for snapshot in snapshots:
        at = snapshot.at.astimezone(UTC)
        if session_expiry is None:
            session_expiry = resolve_expiry(asset, at, expiry_mode)
        if expiry is None and state is not None and not state["legs"] and at >= session_expiry:
            sessions.append(state)
            state = None
            session_expiry = resolve_expiry(asset, at, expiry_mode)
        if state is not None and state["legs"] and at > session_expiry and not snapshot.settlement_spot:
            sessions.append(state)
            state = None
            if expiry is not None:
                break
            session_expiry = resolve_expiry(asset, at, expiry_mode)
        quotes = chain(snapshot.tickers, asset, at, session_expiry)
        if state is None and session_expiry - at > timedelta(minutes=10):
            state = enter(quotes, lots, at, target_delta=target_delta, max_delta_diff=max_delta_diff)
        elif state and state["legs"]:
            state["status"] = step(state, quotes, lots, at, stop_loss, target=target,
                                   stop_unit=stop_unit, target_unit=target_unit,
                                   settlement_spot=snapshot.settlement_spot,
                                   exit_buffer_minutes=getattr(snapshot, "exit_buffer_minutes", 1),
                                   roll_ratio=roll_ratio,
                                   max_delta_diff=max_delta_diff)
    if state:
        sessions.append(state)
    return summarize_sessions(sessions)
