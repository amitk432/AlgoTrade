from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from app.delta_neutral.engine import Quote, chain, enter, step
from app.delta_neutral.service import replay

NOW = datetime(2026, 12, 18, 5, tzinfo=UTC)
C = "C-BTC-95000-181226"
P = "P-BTC-90000-181226"
P2 = "P-BTC-92000-181226"


def q(symbol, price, delta):
    return Quote(symbol, price, price, delta, .001, 93000)


def initial():
    return {C:q(C, 100, .25), P:q(P, 100, .25)}


def test_roll_profitable_cheaper_only_and_match_remaining_delta():
    state = enter(initial(), 10, NOW)
    quotes = {C:q(C,  90, .42), P:q(P, 30, .08), P2:q(P2, 65, .42)}
    assert step(state, quotes, 10, NOW+timedelta(minutes=5), 100) == "rolled"
    assert state["legs"]["C"]["symbol"] == C
    assert state["legs"]["P"]["symbol"] == P2
    assert state["events"][0]["symbol"] == P
    assert state["events"][0]["net"] > 0
    assert state["legs"]["P"]["method"] == "delta"


def test_unprofitable_cheaper_leg_and_missing_replacement():
    state = enter(initial(), 10, NOW)
    assert step(state, {C:q(C, 330, .50), P:q(P, 110, .25), P2:q(P2, 200, .50)}, 10, NOW,100) == "cheaper_leg_not_profitable"
    assert step(state, {C:q(C, 90, .50), P:q(P, 20, .10)}, 10, NOW,100) == "replacement_unavailable"


def test_fallback_is_explicit_and_same_day():
    quotes = {C:q(C,100,None),P:q(P,95,None)}
    state = enter(quotes,1,NOW)
    assert state["legs"]["C"]["method"] == "premium_fallback"
    tickers = [{"symbol": C, "quotes":{"best_bid":10,"best_ask":11},"spot_price":93000,"greeks":{"delta":.25}},
               {"symbol":"P-BTC-90000-191226","quotes":{"best_bid":10,"best_ask":11},"spot_price":93000}]
    assert list(chain(tickers,"BTC",NOW)) == [C]


def test_pause_stops_roll_and_stop_loss_closes():
    state=enter(initial(),10,NOW)
    quotes={C:q(C,90,.4),P:q(P,20,.1),P2:q(P2,60,.4)}
    assert step(state,quotes,10,NOW,100,permit_roll=False)=="holding"
    assert step(state,{C:q(C,10000,.9),P:q(P,20,.1)},10,NOW,1)=="closed"
    assert not state["legs"]


def test_gold_expiry_and_replay_incomplete():
    quotes=[{"symbol":f"{side}-XAUT-{strike}-181226","quotes":{"best_bid":10,"best_ask":11},"spot_price":3000}
            for side,strike in (("C",3010),("P",2990))]
    result=replay([SimpleNamespace(at=NOW,tickers=quotes,settlement_spot=None)],"XAUT",1,100)
    assert result["closed_sessions"]==0
    assert result["incomplete_sessions"]==1
    assert result["sessions"][0]["expiry"].endswith("16:00:00+00:00")


def test_live_permission_denies_open_before_exchange_call(monkeypatch):
    import asyncio

    from app.delta_neutral import live

    async def mode():
        return "close_only"
    monkeypatch.setattr(live, "permission_for", lambda _: mode)
    algo = SimpleNamespace(is_active=True, lots_per_leg=1)
    cycle, state, status = asyncio.run(live.execute(None, algo, None, object(), None, None,
        enter(initial(),1,NOW), initial(), [], NOW))
    assert cycle is None and state is None and status=="live_permission_required"


def test_live_pending_never_resubmits():
    import asyncio

    from app.delta_neutral import live
    cycle=SimpleNamespace(exit_thresholds={"pending":[{"client_order_id":"dn123"}]})
    result=asyncio.run(live.execute(None,None,None,object(),cycle,None,None,None,None,NOW))
    assert result==(cycle,None,"execution_uncertain")


def test_live_full_fill_and_partial_fill_journal(monkeypatch):
    import asyncio
    from contextlib import asynccontextmanager

    from app.delta_neutral import live

    async def run(partial):
        pending = SimpleNamespace(id=101, exit_thresholds={})
        orders = []
        class DB:
            async def get(self, *args, **kwargs):
                return pending
        class Sessions:
            @asynccontextmanager
            async def begin(self):
                yield DB()
        async def persist(*args):
            return pending.id
        async def mode():
            return "live"
        async def margin(*args):
            return 1
        async def available(*args):
            return 100
        class Client:
            async def margined_positions(self):
                return []
            async def open_orders(self):
                return []
            async def place_order(self, payload):
                orders.append(payload)
                return {"id":len(orders),"size":1,"unfilled_size":1 if partial else 0,
                        "average_fill_price":payload["limit_price"]}
        monkeypatch.setattr(live,"sessions",Sessions())
        monkeypatch.setattr(live,"persist_pending",persist)
        monkeypatch.setattr(live,"permission_for",lambda _:mode)
        monkeypatch.setattr(live,"estimate_entry_margin",margin)
        monkeypatch.setattr(live,"available_margin_usd",available)
        quotes={C:Quote(C,100,101,.25,.001,93000,1),P:Quote(P,100,101,.25,.001,93000,2)}
        tickers=[{"symbol":symbol} for symbol in quotes]
        algo=SimpleNamespace(is_active=True,lots_per_leg=1)
        _,state,status=await live.execute(DB(),algo,None,Client(),None,None,enter(quotes,1,NOW),quotes,tickers,NOW)
        assert len(orders)==(1 if partial else 2)
        assert all(order["time_in_force"]=="ioc" and not order["reduce_only"] for order in orders)
        assert "pending" in pending.exit_thresholds
        assert status==("execution_uncertain" if partial else "executed")
        if not partial:
            assert state["legs"]["C"]["entry"]==100
    asyncio.run(run(False))
    asyncio.run(run(True))


def test_percentage_stop_and_target_use_initial_credit_after_roll():
    state = enter(initial(), 10, NOW)
    assert state["initial_credit_usd"] == 2
    quotes = {C:q(C,90,.42),P:q(P,30,.08),P2:q(P2,65,.42)}
    assert step(state,quotes,10,NOW,30,stop_unit="percent",target=60,target_unit="percent")=="rolled"
    assert state["initial_credit_usd"] == 2
    assert step(state,{C:q(C,10,.1),P2:q(P2,10,.1)},10,NOW+timedelta(minutes=2),30,
                stop_unit="percent",target=60,target_unit="percent")=="closed"
    assert state["events"][-1]["reason"]=="target"
    loss_state=enter(initial(),10,NOW)
    assert step(loss_state,{C:q(C,160,.4),P:q(P,110,.25)},10,NOW,30,stop_unit="percent")=="closed"
    assert loss_state["events"][-1]["reason"]=="stop_loss"


def test_evening_gold_entry_keeps_next_expiry_across_midnight():
    from app.delta_neutral.engine import next_expiry
    evening=datetime(2026,12,18,16,30,tzinfo=UTC)
    expiry=next_expiry("XAUT",evening)
    assert expiry==datetime(2026,12,19,16,tzinfo=UTC)
    call="C-XAUT-3010-191226"
    put="P-XAUT-2990-191226"
    def rows(price):
        return [{"symbol":symbol,"quotes":{"best_bid":price,"best_ask":price},"spot_price":3000,
                 "greeks":{"delta":.25}} for symbol in (call,put)]
    snapshots=[
        SimpleNamespace(at=evening,tickers=rows(100),settlement_spot=None),
        SimpleNamespace(at=datetime(2026,12,19,5,tzinfo=UTC),tickers=rows(20),settlement_spot=None),
        SimpleNamespace(at=expiry,tickers=[],settlement_spot=3000),
    ]
    result=replay(snapshots,"XAUT",10,30,stop_unit="percent",target=50,target_unit="percent",expiry=expiry)
    assert result["closed_sessions"]==1
    assert result["sessions"][0]["events"][-1]["reason"]=="target"


def test_historical_range_skips_dates_before_gold_options_listing(monkeypatch):
    import asyncio
    from datetime import date, time

    from app.delta_neutral import history
    observed=[]
    async def fetch(asset, day, entry, expiry_mode="daily"):
        observed.append(day)
        return []
    monkeypatch.setattr(history,"historical_session",fetch)
    progress=[]
    result=asyncio.run(history.historical_range("XAUT",date(2026,7,18),date(2026,7,24),time(22),1,30,
                                               progress=lambda done,total,day:progress.append(done)))
    assert observed==[date(2026,7,22),date(2026,7,23),date(2026,7,24)]
    assert len(result["missing_dates"])==7
    assert progress[-1]==7


def test_resolve_expiry_daily_next_day_and_weekly():
    from datetime import datetime

    from app.delta_neutral.engine import IST, resolve_expiry

    # Tuesday 22 Dec 2026, 09:30 IST (before 17:30 BTC expiry)
    tue = datetime(2026, 12, 22, 9, 30, tzinfo=IST)
    assert resolve_expiry("BTC", tue, "daily").date().isoformat() == "2026-12-22"
    assert resolve_expiry("BTC", tue, "next_day").date().isoformat() == "2026-12-23"
    assert resolve_expiry("BTC", tue, "weekly").date().isoformat() == "2026-12-25"  # Friday
    assert resolve_expiry("BTC", tue, "next_weekly").date().isoformat() == "2027-01-01"  # Next Friday

    # Friday 25 Dec 2026, 18:00 IST (after 17:30 BTC expiry -> rolls to next Friday 1 Jan)
    fri_late = datetime(2026, 12, 25, 18, 0, tzinfo=IST)
    assert resolve_expiry("BTC", fri_late, "daily").date().isoformat() == "2026-12-26"
    assert resolve_expiry("BTC", fri_late, "next_day").date().isoformat() == "2026-12-27"
    assert resolve_expiry("BTC", fri_late, "weekly").date().isoformat() == "2027-01-01"
    assert resolve_expiry("BTC", fri_late, "next_weekly").date().isoformat() == "2027-01-08"


def test_bs_implied_delta_atm_and_invalid():
    from app.delta_neutral.engine import bs_implied_delta, bs_option_price

    t_years = 5.0 / 365.0
    atm_call = bs_option_price(3900.0, 3900.0, t_years, 0.25, "C")
    delta = bs_implied_delta(3900.0, 3900.0, t_years, atm_call, "C")
    assert delta is not None and 0.49 <= delta <= 0.52

    otm_put = bs_option_price(3900.0, 3820.0, t_years, 0.25, "P")
    p_delta = bs_implied_delta(3900.0, 3820.0, t_years, otm_put, "P")
    assert p_delta is not None and 0.18 <= p_delta <= 0.30

    assert bs_implied_delta(3900.0, 3800.0, t_years, 5.0, "C") is None


def test_roll_prefers_otm_and_caps_delta_at_atm():
    from app.delta_neutral.engine import Quote, enter, step

    at = datetime(2026, 12, 11, 16, 30, tzinfo=UTC)
    initial = {
        "C-XAUT-3940-181226": Quote("C-XAUT-3940-181226", 14.0, 14.0, 0.25, 0.001, 3900.0),
        "P-XAUT-3860-181226": Quote("P-XAUT-3860-181226", 14.0, 14.0, 0.25, 0.001, 3900.0),
    }
    state = enter(initial, 100, at, target_delta=0.25)
    # Heavy call goes deep ITM (0.75 delta), cheap put drops to 5.0.
    # ITM put 3960 has delta 0.72, OTM put 3920 has delta 0.46.
    # Engine must prefer OTM put 3920 (capped at 0.50 delta) instead of deep ITM 3960.
    later = at + timedelta(hours=24)
    quotes = {
        "C-XAUT-3940-181226": Quote("C-XAUT-3940-181226", 35.0, 35.0, 0.75, 0.001, 3925.0),
        "P-XAUT-3860-181226": Quote("P-XAUT-3860-181226", 5.0, 5.0, 0.12, 0.001, 3925.0),
        "P-XAUT-3920-181226": Quote("P-XAUT-3920-181226", 20.0, 20.0, 0.48, 0.001, 3925.0),
        "P-XAUT-3960-181226": Quote("P-XAUT-3960-181226", 45.0, 45.0, 0.72, 0.001, 3925.0),
    }
    action = step(state, quotes, 100, later, 100.0, stop_unit="usd", roll_ratio=3.0)
    assert action == "rolled"
    assert state["legs"]["P"]["symbol"] == "P-XAUT-3920-181226"
    assert state["legs"]["P"]["method"] == "delta"


def test_strict_same_delta_entry_skips_mismatched_pair():
    from app.delta_neutral.engine import Quote, enter

    at = datetime(2026, 11, 1, 4, 0, tzinfo=UTC)
    # Exact user case: Put 0.19 delta vs Call 0.30 delta (gap 0.11 > 0.03) -> MUST NOT enter.
    lopsided = {
        "C-BTC-78000-011126": Quote("C-BTC-78000-011126", 78.0, 78.0, 0.30, 0.001, 77700.0),
        "P-BTC-77400-011126": Quote("P-BTC-77400-011126", 46.0, 46.0, 0.19, 0.001, 77700.0),
    }
    assert enter(lopsided, 100, at, target_delta=0.25, max_delta_diff=0.03) is None

    # Adding a matching 0.21 delta Call (gap 0.02 <= 0.03) -> MUST pick 0.21C + 0.19P.
    matched = {
        **lopsided,
        "C-BTC-78200-011126": Quote("C-BTC-78200-011126", 48.0, 48.0, 0.21, 0.001, 77700.0),
    }
    state = enter(matched, 100, at, target_delta=0.25, max_delta_diff=0.03)
    assert state is not None
    assert state["legs"]["C"]["symbol"] == "C-BTC-78200-011126"
    assert state["legs"]["P"]["symbol"] == "P-BTC-77400-011126"
