"""Explicitly enabled native MT5 live executor.

Every mutation is tied to an expiring, one-time server claim. Never retry an
ambiguous broker result. Existing or foreign positions are not adopted.
"""

import math
import time
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal


def D(value):
    return Decimal(str(value))


def broker_state(mt5, symbol, magic):
    positions = mt5.positions_get(symbol=symbol)
    orders = mt5.orders_get(symbol=symbol)
    if positions is None or orders is None:
        return {"state": "unavailable"}
    if (
        orders
        or len(positions) > 1
        or any(p.symbol != symbol or int(p.magic) != magic for p in positions)
    ):
        return {"state": "conflict"}
    if not positions:
        return {"state": "flat"}
    position = positions[0]
    if (
        not position.sl
        or not position.tp
        or not position.price_open
        or position.volume <= 0
    ):
        return {"state": "conflict"}
    side = (
        "long"
        if position.type == mt5.POSITION_TYPE_BUY
        else "short"
        if position.type == mt5.POSITION_TYPE_SELL
        else None
    )
    if not side:
        return {"state": "conflict"}
    return {
        "state": "owned",
        "position": {
            "ticket": int(position.ticket),
            "side": side,
            "lots": float(position.volume),
            "entry": float(position.price_open),
            "stop": float(position.sl),
            "target": float(position.tp),
        },
    }


def rejected(reason):
    return {"status": "rejected", "reason": reason}


def tick_round(price, tick, rounding):
    return (price / tick).to_integral_value(rounding=rounding) * tick


def execute_claim(mt5, claim, *, expected_login, expected_server, now=None):
    """Execute one claimed intent after fresh local account and risk checks."""
    now = time.time() if now is None else now
    if now > claim["expires_at"]:
        return rejected("expired")
    symbol, magic, action, config = (
        claim["symbol"],
        claim["magic"],
        claim["action"],
        claim["config"],
    )
    account, terminal = mt5.account_info(), mt5.terminal_info()
    if (
        not account
        or int(account.login) != expected_login
        or account.server != expected_server
        or not terminal
        or not terminal.connected
        or not terminal.trade_allowed
        or not account.trade_allowed
        or not getattr(account, "trade_expert", False)
    ):
        return rejected("execution_disabled")
    # Netting accounts can merge manual and algo trades into one position, losing ownership isolation.
    if getattr(account, "margin_mode", None) != getattr(mt5, "ACCOUNT_MARGIN_MODE_RETAIL_HEDGING", 2):
        return rejected("unsupported_mode")
    state = broker_state(mt5, symbol, magic)
    close = action == "close"
    if close:
        expected = claim.get("expected_position")
        position = state.get("position")
        if (
            state["state"] != "owned"
            or not expected
            or not position
            or any(position[key] != expected[key] for key in ("ticket", "side", "lots"))
        ):
            return rejected("position_conflict")
    elif state["state"] != "flat":
        return rejected("position_conflict")
    spec = mt5.symbol_info(symbol)
    tick = mt5.symbol_info_tick(symbol)
    if (
        not spec
        or spec.name != symbol
        or not tick
        or not 0 <= now - tick.time_msc / 1000 <= 30
        or tick.bid <= 0
        or tick.ask < tick.bid
    ):
        return rejected("quote_stale")
    point, tick_size = D(spec.point), D(spec.trade_tick_size)
    if point <= 0 or tick_size <= 0:
        return rejected("unsupported_mode")
    # Require fill-or-kill where supported: partial execution is never knowingly requested.
    execution = spec.trade_exemode
    instant_or_request = execution in (
        getattr(mt5, "SYMBOL_TRADE_EXECUTION_REQUEST", 0),
        getattr(mt5, "SYMBOL_TRADE_EXECUTION_INSTANT", 1),
    )
    if not instant_or_request and not int(spec.filling_mode) & getattr(
        mt5, "SYMBOL_FILLING_FOK", 1
    ):
        return rejected("unsupported_mode")
    if close:
        buy = position["side"] == "short"
        lots = D(position["lots"])
    else:
        if account.currency != "USD" or spec.trade_mode != getattr(
            mt5, "SYMBOL_TRADE_MODE_FULL", 4
        ):
            return rejected("unsupported_mode")
        if action not in ("open_long", "open_short"):
            return rejected("unsupported_mode")
        buy = action == "open_long"
        lots = D(config["lots"])
    minimum, maximum, step = map(
        D, (spec.volume_min, spec.volume_max, spec.volume_step)
    )
    if (
        step <= 0
        or not minimum <= lots <= maximum
        or (lots - minimum) % step
        or (getattr(spec, "volume_limit", 0) > 0 and lots > D(spec.volume_limit))
    ):
        return rejected("lot_invalid")
    price = D(tick.ask if buy else tick.bid)
    side = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": symbol,
        "volume": float(lots),
        "type": side,
        "magic": magic,
        "comment": "DR-MT5-" + claim["id"][:16],
        "deviation": int(config["max_slippage_points"]),
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": mt5.ORDER_FILLING_FOK,
    }
    if execution != getattr(mt5, "SYMBOL_TRADE_EXECUTION_MARKET", 2):
        request["price"] = float(price)
    if close:
        request["position"] = position["ticket"]
    else:
        if (D(tick.ask) - D(tick.bid)) / point > D(config["max_spread_points"]):
            return rejected("spread_limit")
        direction = 1 if buy else -1
        stop = tick_round(
            price - direction * D(config["stop_points"]) * point,
            tick_size,
            ROUND_CEILING if buy else ROUND_FLOOR,
        )
        target = tick_round(
            price + direction * D(config["target_points"]) * point,
            tick_size,
            ROUND_FLOOR if buy else ROUND_CEILING,
        )
        min_distance = D(spec.trade_stops_level) * point
        trigger = D(tick.bid if buy else tick.ask)
        if (
            min(stop, target) <= 0
            or direction * (trigger - stop) <= 0
            or direction * (target - trigger) <= 0
            or direction * (trigger - stop) < min_distance
            or direction * (target - trigger) < min_distance
        ):
            return rejected("stops_invalid")
        worst_entry = price + direction * D(config["max_slippage_points"]) * point
        risk = mt5.order_calc_profit(
            side, symbol, float(lots), float(worst_entry), float(stop)
        )
        margin = mt5.order_calc_margin(side, symbol, float(lots), float(worst_entry))
        if (
            risk is None
            or not math.isfinite(risk)
            or risk >= 0
            or -D(risk) + 2 * lots * D(config["commission_per_lot"])
            > D(config["max_loss_usd"])
        ):
            return rejected("risk_limit")
        if (
            margin is None
            or not math.isfinite(margin)
            or margin < 0
            or D(margin) > D(config["max_margin_usd"])
            or D(margin) > D(account.margin_free)
        ):
            return rejected("margin_limit")
        request.update(sl=float(stop), tp=float(target))
    check = mt5.order_check(request)
    if check is None or check.retcode != 0:
        return {
            **rejected("broker_check_failed"),
            "retcode": int(check.retcode) if check else None,
        }
    # Recheck expiry and the symbol's actual position before sending, after the broker check.
    if time.time() > claim["expires_at"]:
        return rejected("expired")
    verified = mt5.account_info()
    if (
        not verified
        or int(verified.login) != expected_login
        or verified.server != expected_server
    ):
        return rejected("position_conflict")
    state_after = broker_state(mt5, symbol, magic)
    if state_after != state:
        return rejected("position_conflict")
    try:
        result = mt5.order_send(request)
    except Exception:
        return {"status": "ambiguous", "reason": "broker_uncertain"}
    if result is None:
        return {"status": "ambiguous", "reason": "broker_uncertain"}
    code = int(result.retcode)
    detail = {
        "retcode": code,
        "order": int(getattr(result, "order", 0)),
        "deal": int(getattr(result, "deal", 0)),
    }
    if (
        code == mt5.TRADE_RETCODE_DONE
        and math.isclose(float(result.volume), float(lots), rel_tol=0, abs_tol=1e-8)
        and result.price > 0
    ):
        return {
            "status": "done",
            "reason": "filled",
            "price": float(result.price),
            "volume": float(result.volume),
            **detail,
        }
    deterministic_rejects = {
        getattr(mt5, name, -1)
        for name in (
            "TRADE_RETCODE_REJECT",
            "TRADE_RETCODE_INVALID",
            "TRADE_RETCODE_INVALID_VOLUME",
            "TRADE_RETCODE_INVALID_PRICE",
            "TRADE_RETCODE_INVALID_STOPS",
            "TRADE_RETCODE_TRADE_DISABLED",
            "TRADE_RETCODE_MARKET_CLOSED",
            "TRADE_RETCODE_NO_MONEY",
            "TRADE_RETCODE_PRICE_CHANGED",
            "TRADE_RETCODE_PRICE_OFF",
            "TRADE_RETCODE_INVALID_FILL",
        )
    }
    if code in deterministic_rejects:
        return {**rejected("broker_rejected"), **detail}
    return {"status": "ambiguous", "reason": "broker_uncertain", **detail}


def synchronize_trading(
    mt5, client, *, allow_live_orders=False, expected_login=None, expected_server=None
):
    """Native local opt-in is mandatory even when the server authorizes live algos."""
    if not allow_live_orders:
        return
    trading = client.request("/trading")
    if not trading["enabled"]:
        return
    for algo in trading["algos"]:
        state = broker_state(mt5, algo["symbol"], algo["magic"])
        result = client.request(f"/algos/{algo['id']}/reconcile", state)
        if not result.get("intent_id"):
            continue
        ident = result["intent_id"]
        claim = client.request(f"/intents/{ident}/claim", {})
        account = mt5.account_info()
        if (
            not account
            or int(account.login) != expected_login
            or account.server != expected_server
        ):
            outcome = rejected("position_conflict")
        else:
            try:
                outcome = execute_claim(
                    mt5,
                    claim,
                    expected_login=expected_login,
                    expected_server=expected_server,
                )
            except Exception:
                # The claim is consumed: never send a second order after an uncertain exception.
                outcome = {"status": "ambiguous", "reason": "broker_uncertain"}
        client.request(
            f"/intents/{ident}/result", {"receipt": claim["receipt"], **outcome}
        )
        # Reconcile actual broker state after the order, even on uncertain results.
        client.request(
            f"/algos/{algo['id']}/reconcile",
            broker_state(mt5, algo["symbol"], algo["magic"]),
        )
