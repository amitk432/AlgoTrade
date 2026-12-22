"""Causal same-day short-option selection and single-leg adjustment."""
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, time, timedelta
from math import erf, exp, isfinite, log, pi, sqrt
from zoneinfo import ZoneInfo

from app.services.finance_math import option_fee_per_btc

IST = ZoneInfo("Asia/Kolkata")
STRATEGY = "delta_neutral"


def expiry_at(asset, day):
    return datetime.combine(day, time(16 if asset == "XAUT" else 12), UTC)


@dataclass(frozen=True)
class Quote:
    symbol: str
    bid: float
    ask: float
    delta: float | None
    contract_value: float
    spot: float
    product_id: int | None = None
    gamma: float | None = None
    theta: float | None = None
    vega: float | None = None

    @property
    def side(self):
        return self.symbol[0]

    @property
    def strike(self):
        return float(self.symbol.split("-")[2])

    def fee(self, price, lots):
        return option_fee_per_btc(self.spot, price) * lots * self.contract_value


def positive(value):
    try:
        number = float(value)
        return number if isfinite(number) and number > 0 else None
    except (TypeError, ValueError):
        return None


def next_expiry(asset, at):
    return resolve_expiry(asset, at, "daily")


def resolve_expiry(asset, at, expiry_mode: str = "daily"):
    day = at.astimezone(IST).date()
    today_expiry = expiry_at(asset, day)
    is_today_open = today_expiry - at > timedelta(minutes=10)
    if expiry_mode == "next_day":
        return expiry_at(asset, day + timedelta(days=1 if is_today_open else 2))
    if expiry_mode == "weekly":
        # Delta Exchange weekly expiry falls on Friday (weekday 4).
        days_ahead = (4 - day.weekday()) % 7
        if days_ahead == 0 and not is_today_open:
            days_ahead = 7
        return expiry_at(asset, day + timedelta(days=days_ahead))
    if expiry_mode == "next_weekly":
        # Next Friday: one full week after the upcoming Friday expiry.
        days_ahead = (4 - day.weekday()) % 7
        if days_ahead == 0 and not is_today_open:
            days_ahead = 7
        return expiry_at(asset, day + timedelta(days=days_ahead + 7))
    return today_expiry if is_today_open else expiry_at(asset, day + timedelta(days=1))


def chain(tickers, asset, at, expiry=None):
    suffix = (expiry or next_expiry(asset, at)).strftime("%d%m%y")
    result = {}
    for row in tickers:
        symbol = str(row.get("symbol", ""))
        parts = symbol.split("-")
        if len(parts) != 4 or parts[0] not in ("C", "P") or parts[1] != asset or parts[3] != suffix or not positive(parts[2]):
            continue
        q = row.get("quotes") or {}
        bid, ask = positive(q.get("best_bid")), positive(q.get("best_ask"))
        spot = positive(row.get("spot_price"))
        cv = positive(row.get("contract_value")) or 0.001
        raw_greeks = row.get("greeks") or {}
        raw_delta = raw_greeks.get("delta")
        delta = abs(float(raw_delta)) if _valid_delta(raw_delta) else None
        gamma = float(raw_greeks["gamma"]) if raw_greeks.get("gamma") is not None else None
        theta = float(raw_greeks["theta"]) if raw_greeks.get("theta") is not None else None
        vega = float(raw_greeks["vega"]) if raw_greeks.get("vega") is not None else None
        if bid and ask and ask >= bid and spot:
            result[symbol] = Quote(symbol, bid, ask, delta, cv, spot, row.get("product_id"), gamma, theta, vega)
    return result


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + erf(x / sqrt(2.0)))


def bs_option_price(spot: float, strike: float, t_years: float, vol: float, side: str) -> float:
    if spot <= 0 or strike <= 0 or t_years <= 0 or vol <= 0:
        return max(0.0, spot - strike if side == "C" else strike - spot)
    s_rt = vol * sqrt(t_years)
    d1 = (log(spot / strike) + 0.5 * vol * vol * t_years) / s_rt
    d2 = d1 - s_rt
    if side == "C":
        return spot * _norm_cdf(d1) - strike * _norm_cdf(d2)
    return strike * _norm_cdf(-d2) - spot * _norm_cdf(-d1)


def bs_greeks(spot: float, strike: float, t_years: float, price: float, side: str) -> dict[str, float] | None:
    """Invert Black-Scholes (r=0) from an observed option mark price and return Δ, Γ, Θ (/day), ν (/1% IV)."""
    if spot <= 0 or strike <= 0 or t_years <= 0 or price <= 0:
        return None
    intrinsic = max(0.0, spot - strike if side == "C" else strike - spot)
    if price <= intrinsic + 1e-6 or price >= (spot if side == "C" else strike):
        return None
    lo, hi = 0.01, 5.0
    if bs_option_price(spot, strike, t_years, lo, side) > price:
        return None
    if bs_option_price(spot, strike, t_years, hi, side) < price:
        return None
    for _ in range(36):
        mid = 0.5 * (lo + hi)
        if bs_option_price(spot, strike, t_years, mid, side) < price:
            lo = mid
        else:
            hi = mid
    vol = 0.5 * (lo + hi)
    sqrt_t = sqrt(t_years)
    s_rt = vol * sqrt_t
    d1 = (log(spot / strike) + 0.5 * vol * vol * t_years) / s_rt
    pdf = exp(-0.5 * d1 * d1) / sqrt(2.0 * pi)
    delta = _norm_cdf(d1) if side == "C" else _norm_cdf(d1) - 1.0
    abs_d = abs(delta)
    if not (0 < abs_d <= 1):
        return None
    gamma = pdf / (spot * s_rt)
    theta_per_day = -(spot * pdf * vol) / (2.0 * sqrt_t) / 365.0
    vega_per_pct = (spot * pdf * sqrt_t) / 100.0
    return {
        "delta": round(delta, 4),
        "gamma": round(gamma, 6),
        "theta": round(theta_per_day, 4),
        "vega": round(vega_per_pct, 4),
    }


def bs_implied_delta(spot: float, strike: float, t_years: float, price: float, side: str) -> float | None:
    """Invert Black-Scholes (r=0) from an observed option mark price and return abs(delta)."""
    greeks = bs_greeks(spot, strike, t_years, price, side)
    return round(abs(greeks["delta"]), 6) if greeks else None


def _valid_delta(value):
    try:
        return 0 < abs(float(value)) <= 1
    except (TypeError, ValueError):
        return False


def initial_pair(quotes, target_delta: float = 0.25, max_delta_diff: float = 0.03):
    calls = [q for q in quotes.values() if q.side == "C" and q.strike >= q.spot]
    puts = [q for q in quotes.values() if q.side == "P" and q.strike <= q.spot]
    if not calls or not puts:
        return None
    known_c = [q for q in calls if q.delta is not None]
    known_p = [q for q in puts if q.delta is not None]
    if known_c and known_p:
        # Strict Delta Neutral rule: both legs MUST have the same delta within max_delta_diff.
        # If no matching pair exists, do NOT enter.
        matched = [
            (c, p)
            for c in known_c
            for p in known_p
            if abs(c.delta - p.delta) <= max_delta_diff
        ]
        if not matched:
            return None
        best_c, best_p = min(
            matched,
            key=lambda pair: (
                abs(pair[0].delta - target_delta) + abs(pair[1].delta - target_delta),
                abs(pair[0].delta - pair[1].delta),
            ),
        )
        return (best_c, best_p, "delta")
    # If both Greeks are missing, target `target_delta` of the near-ATM combined premium.
    # This is a premium heuristic and carries no implied delta assertion.
    if known_c or known_p:
        anchor = min(known_c or known_p, key=lambda q: abs(q.delta - target_delta))
    else:
        atm_call = min(calls, key=lambda q: abs(q.strike - q.spot))
        atm_put = min(puts, key=lambda q: abs(q.strike - q.spot))
        target = (atm_call.bid + atm_put.bid) * target_delta
        anchor = min(calls, key=lambda q: abs(q.bid - target))
    opposite = puts if anchor.side == "C" else calls
    match = min(opposite, key=lambda q: abs(q.bid - anchor.bid))
    return (anchor, match, "premium_fallback") if anchor.side == "C" else (match, anchor, "premium_fallback")


def open_leg(quote, lots, at, method):
    return {**asdict(quote), "entry": quote.bid, "entry_fee": quote.fee(quote.bid, lots),
            "opened_at": at.isoformat(), "method": method}


def enter(quotes, lots, at, *, target_delta: float = 0.25, max_delta_diff: float = 0.03):
    picked = initial_pair(quotes, target_delta=target_delta, max_delta_diff=max_delta_diff)
    if not picked:
        return None
    call, put, method = picked
    return {"legs": {q.side: open_leg(q, lots, at, method) for q in (call, put)},
            "booked_gross": 0., "booked_fees": 0., "events": [], "armed": True,
            "initial_credit_usd": sum(q.bid * q.contract_value * lots for q in (call, put)),
            "expiry": expiry_at(call.symbol.split("-")[1], datetime.strptime(call.symbol.split("-")[-1], "%d%m%y").date()).isoformat()}


def close_value(leg, quote, lots):
    gross = (leg["entry"] - quote.ask) * lots * leg["contract_value"]
    fees = leg["entry_fee"] + option_fee_per_btc(quote.spot, quote.ask) * lots * leg["contract_value"]
    return gross, fees


def close_leg(state, side, quote, lots, at, reason):
    leg = state["legs"].pop(side)
    gross, fees = close_value(leg, quote, lots)
    state["booked_gross"] += gross
    state["booked_fees"] += fees
    state["events"].append({
        "symbol": leg["symbol"], "opened_at": leg["opened_at"], "closed_at": at.isoformat(),
        "entry": leg["entry"], "exit": quote.ask, "gross": gross, "fees": fees,
        "net": gross - fees, "reason": reason, "method": leg["method"],
        "entry_greeks": {
            "delta": leg.get("delta"),
            "gamma": leg.get("gamma"),
            "theta": leg.get("theta"),
            "vega": leg.get("vega"),
        },
    })


def step(state, quotes, lots, at, stop_loss, *, target=0., stop_unit="usd", target_unit="usd",
         permit_roll=True, settlement_spot=None, exit_buffer_minutes=1, roll_ratio: float = 3.0,
         max_delta_diff: float = 0.03):
    expiry = datetime.fromisoformat(state["expiry"])
    if not state["legs"]:
        return "closed"
    if at >= expiry and settlement_spot:
        for side, leg in list(state["legs"].items()):
            strike = float(leg["symbol"].split("-")[2])
            intrinsic = max(0., settlement_spot - strike if side == "C" else strike - settlement_spot)
            close_leg(state, side, Quote(leg["symbol"], intrinsic, intrinsic, None, leg["contract_value"], settlement_spot), lots, at, "settlement")
        return "closed"
    if at >= expiry:
        return "settlement_data_required"
    current = {side: quotes.get(leg["symbol"]) for side, leg in state["legs"].items()}
    if any(q is None for q in current.values()):
        return "missing_quotes"
    gross = state["booked_gross"]
    fees = state["booked_fees"]
    for side, quote in current.items():
        g, f = close_value(state["legs"][side], quote, lots)
        gross += g
        fees += f
    state["gross"], state["fees"], state["net"] = gross, fees, gross - fees
    initial_credit = state.get("initial_credit_usd")
    # Existing open cycles predate the field and retain their original USD limits.
    loss_limit = stop_loss * initial_credit / 100 if stop_unit == "percent" and initial_credit is not None else stop_loss
    target_limit = target * initial_credit / 100 if target_unit == "percent" and initial_credit is not None else target
    reason = ("stop_loss" if gross - fees <= -loss_limit else
              "target" if target_limit > 0 and gross - fees >= target_limit else
              "expiry_exit" if expiry - at <= timedelta(minutes=exit_buffer_minutes) else None)
    if reason:
        for side, quote in current.items():
            close_leg(state, side, quote, lots, at, reason)
        return "closed"
    cheap, heavy = sorted(current.values(), key=lambda q: q.ask)
    ratio = heavy.ask / cheap.ask
    if ratio < roll_ratio:
        state["armed"] = True
        return "holding"
    if not permit_roll or not state["armed"] or expiry - at <= timedelta(minutes=10):
        return "holding"
    old = state["legs"][cheap.side]
    g, f = close_value(old, cheap, lots)
    if g <= f:
        return "cheaper_leg_not_profitable"
    candidates = [q for q in quotes.values() if q.side == cheap.side and q.symbol != cheap.symbol]
    if not candidates:
        return "replacement_unavailable"
    # Prefer OTM / ATM strikes so rolling never jumps deep ITM past spot.
    otm = [q for q in candidates if (q.strike >= q.spot if cheap.side == "C" else q.strike <= q.spot)]
    pool = otm or candidates
    known = [q for q in pool if q.delta is not None]
    if heavy.delta is not None and known:
        target_d = min(heavy.delta, 0.50)
        matched = [q for q in known if abs(q.delta - target_d) <= max_delta_diff]
        if not matched:
            return "replacement_unavailable"
        # Match both the heavy leg's current premium (e.g. $30) and its delta.
        replacement = min(matched, key=lambda q: (abs(q.bid - heavy.ask), abs(q.delta - target_d)))
        method = "delta"
    else:
        replacement = min(pool, key=lambda q: abs(q.bid - heavy.ask))
        method = "premium_fallback"
    close_leg(state, cheap.side, cheap, lots, at, "premium_3x")
    state["legs"][cheap.side] = open_leg(replacement, lots, at, method)
    new_asks = sorted(quotes[leg["symbol"]].ask for leg in state["legs"].values())
    state["armed"] = bool(new_asks[0] > 0 and (new_asks[-1] / new_asks[0]) < roll_ratio)
    gross, fees = state["booked_gross"], state["booked_fees"]
    for leg in state["legs"].values():
        g, f = close_value(leg, quotes[leg["symbol"]], lots)
        gross += g
        fees += f
    state.update(gross=gross, fees=fees, net=gross-fees)
    return "rolled"
