"""Causal MT5 EMA execution. Live orders are one-time intents executed only by the native agent."""

from decimal import Decimal
from itertools import pairwise
from uuid import uuid4

from sqlalchemy import func, select

from app.core.config import settings
from app.models.mt5_models import Mt5Algo, Mt5AlgoEvent, Mt5Intent, Mt5MarketBar
from app.mt5_research.catalog import SECONDS


def D(value):
    return Decimal(str(value))


def event(db, algo, kind, payload, now):
    db.add(Mt5AlgoEvent(algo_id=algo.id, kind=kind, payload=payload, time=now))


def ema_signal(rows, fast_period, slow_period):
    if len(rows) < slow_period + 1:
        return 0
    fast = slow = D(rows[0][1])
    previous = current = 0
    for _, price in rows:
        price = D(price)
        fast += (price - fast) * 2 / (fast_period + 1)
        slow += (price - slow) * 2 / (slow_period + 1)
        previous, current = current, (1 if fast > slow else -1 if fast < slow else 0)
    return current if current and current != previous else 0


async def pending(db, algo, now):
    intent = await db.scalar(
        select(Mt5Intent)
        .where(
            Mt5Intent.algo_id == algo.id, Mt5Intent.status.in_(("queued", "claimed"))
        )
        .order_by(Mt5Intent.created_at.desc())
        .limit(1)
        .with_for_update()
    )
    if (
        intent
        and intent.status == "claimed"
        and intent.claimed_at is not None
        and now - intent.claimed_at > 45
    ):
        intent.status = "ambiguous"
        algo.active = False
        algo.error_code = "execution_uncertain"
        event(db, algo, "execution_uncertain", {"intent_id": intent.id}, now)
        return None
    if intent and intent.status == "queued" and intent.expires_at < now:
        intent.status = "expired"
        return None
    return intent


async def queue_intent(db, algo, action, signal_time, now, *, manual=False):
    if await pending(db, algo, now):
        return None
    if not algo.active and not manual:
        return None
    intent = Mt5Intent(
        id=str(uuid4()),
        algo_id=algo.id,
        action=action,
        signal_time=signal_time,
        created_at=now,
        expires_at=now + 30,
        manual=manual,
        status="queued",
    )
    db.add(intent)
    event(db, algo, "execution_queued", {"action": action, "intent_id": intent.id}, now)
    return intent


def fresh_quote(market, now):
    quote = market.get("quote")
    return quote if quote and -1000 <= now * 1000 - quote["time_msc"] <= 30000 else None


def paper_exit(db, algo, quote, spec, reason, now):
    position = algo.position
    side = 1 if position["side"] == "long" else -1
    price = D(quote["bid"] if side == 1 else quote["ask"]) - side * D(
        algo.config["max_slippage_points"]
    ) * D(spec["point"])
    if price <= 0:
        algo.error_code = "invalid_quote"
        return
    size = D(position["lots"]) * D(position["contract_size"])
    gross = (price - D(position["entry"])) * size * side
    commission = D(position["lots"]) * D(algo.config["commission_per_lot"])
    net = gross - commission - D(position["entry_fee"])
    algo.paper_cash = str(D(algo.paper_cash) + gross - commission)
    event(
        db,
        algo,
        "paper_close",
        {
            "symbol": algo.symbol,
            "side": position["side"],
            "entry": position["entry"],
            "exit": str(price),
            "gross": str(gross),
            "net": str(net),
            "reason": reason,
            "lots": position["lots"],
        },
        now,
    )
    algo.position = None


def paper_entry(db, algo, quote, spec, direction, now):
    config = algo.config
    if (
        spec["calc_mode"] not in ("CFD", "CFDLEVERAGE")
        or spec["chart_mode"] != 0
        or spec["profit_currency"] != "USD"
        or spec["margin_currency"] != "USD"
    ):
        algo.error_code = "unsupported_contract"
        return
    point = D(spec["point"])
    lots = D(config["lots"])
    size = lots * D(spec["contract_size"])
    minimum, maximum, step = map(
        D, (spec["volume_min"], spec["volume_max"], spec["volume_step"])
    )
    if (
        not minimum <= lots <= maximum
        or (lots - minimum) % step
        or (spec.get("volume_limit") and lots > D(spec["volume_limit"]))
    ):
        algo.error_code = "invalid_lot"
        return
    spread = (D(quote["ask"]) - D(quote["bid"])) / point
    if spread > D(config["max_spread_points"]):
        algo.error_code = "spread_limit"
        return
    price = (
        D(quote["ask"] if direction == 1 else quote["bid"])
        + direction * D(config["max_slippage_points"]) * point
    )
    stop = price - direction * D(config["stop_points"]) * point
    target = price + direction * D(config["target_points"]) * point
    fee = lots * D(config["commission_per_lot"])
    risk = (
        D(config["stop_points"]) + D(config["max_slippage_points"])
    ) * point * size + fee * 2
    leverage = (
        D(config["paper_leverage"]) if spec["calc_mode"] == "CFDLEVERAGE" else D(1)
    )
    margin = price * size * D(config["paper_margin_rate"]) / leverage
    if (
        min(price, stop, target) <= 0
        or risk > D(config["max_loss_usd"])
        or margin > D(config["max_margin_usd"])
        or risk + margin + fee > D(algo.paper_cash)
    ):
        algo.error_code = "risk_or_margin_limit"
        return
    algo.position = {
        "side": "long" if direction == 1 else "short",
        "entry": str(price),
        "lots": str(lots),
        "stop": str(stop),
        "target": str(target),
        "opened": now,
        "entry_fee": str(fee),
        "point": str(point),
        "contract_size": str(spec["contract_size"]),
    }
    algo.paper_cash = str(D(algo.paper_cash) - fee)
    algo.error_code = None
    event(db, algo, "paper_open", dict(algo.position), now)


async def evaluate_market(db, connection, symbol, now):
    """Called after a valid market report in the same database transaction."""
    market = connection.market[symbol]
    quote = fresh_quote(market, now)
    spec = market["spec"]
    if not quote:
        return
    algos = (
        await db.scalars(
            select(Mt5Algo)
            .where(Mt5Algo.connection_id == connection.id, Mt5Algo.symbol == symbol)
            .with_for_update()
        )
    ).all()
    seconds = SECONDS[connection.timeframe]
    for algo in algos:
        if algo.mode == "paper" and algo.position:
            pos = algo.position
            price = D(quote["bid"] if pos["side"] == "long" else quote["ask"])
            stop = D(pos["stop"])
            target = D(pos["target"])
            if price <= stop if pos["side"] == "long" else price >= stop:
                paper_exit(db, algo, quote, spec, "stop", now)
            elif price >= target if pos["side"] == "long" else price <= target:
                paper_exit(db, algo, quote, spec, "target", now)
        if not algo.active:
            continue
        if algo.mode == "live":
            if (
                not settings.mt5_live_execution_enabled
                or await pending(db, algo, now)
                or not algo.active
            ):
                continue
            if (
                not algo.reconciled_at
                or now - algo.reconciled_at > 60
                or algo.reconcile_state not in ("flat", "owned")
            ):
                continue
        base = select(Mt5MarketBar.time, Mt5MarketBar.close).where(
            Mt5MarketBar.connection_id == connection.id,
            Mt5MarketBar.symbol == symbol,
            Mt5MarketBar.timeframe == connection.timeframe,
        )
        latest = await db.scalar(
            select(func.max(Mt5MarketBar.time)).where(
                Mt5MarketBar.connection_id == connection.id,
                Mt5MarketBar.symbol == symbol,
                Mt5MarketBar.timeframe == connection.timeframe,
            )
        )
        if latest is None or (algo.last_bar is not None and latest <= algo.last_bar):
            continue
        algo.last_bar = latest
        if not 0 <= now - (latest + seconds) <= max(60, seconds * 2):
            continue
        rows = list(
            reversed(
                (
                    await db.execute(
                        base.order_by(Mt5MarketBar.time.desc()).limit(
                            algo.config["slow"] * 3
                        )
                    )
                ).all()
            )
        )
        if any(
            b[0] - a[0] != seconds
            for a, b in pairwise(rows[-(algo.config["slow"] + 1) :])
        ):
            algo.error_code = "history_gap"
            continue
        direction = ema_signal(rows, algo.config["fast"], algo.config["slow"])
        if not direction:
            continue
        if algo.position:
            if (algo.position["side"] == "long") != (direction == 1):
                if algo.mode == "paper":
                    paper_exit(db, algo, quote, spec, "opposite_signal", now)
                else:
                    await queue_intent(db, algo, "close", latest, now)
            continue
        if algo.config["direction"] not in (
            "both",
            "long" if direction == 1 else "short",
        ):
            continue
        if algo.mode == "paper":
            paper_entry(db, algo, quote, spec, direction, now)
        elif algo.reconcile_state == "flat" and (D(quote["ask"]) - D(quote["bid"])) / D(
            spec["point"]
        ) <= D(algo.config["max_spread_points"]):
            await queue_intent(
                db, algo, "open_long" if direction == 1 else "open_short", latest, now
            )


def summarize(algo):
    return {
        "id": algo.id,
        "connection_id": algo.connection_id,
        "name": algo.name,
        "symbol": algo.symbol,
        "mode": algo.mode,
        "active": algo.active,
        "config": algo.config,
        "paper_cash": algo.paper_cash if algo.mode == "paper" else None,
        "position": algo.position,
        "reconcile_state": algo.reconcile_state,
        "reconciled_at": algo.reconciled_at,
        "error_code": algo.error_code,
        "last_bar": algo.last_bar,
    }
