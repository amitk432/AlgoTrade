"""Verify covered historical trade intervals before dispatching a replay."""

import json
import os
from contextlib import closing
from datetime import UTC, datetime, timedelta
from fcntl import LOCK_EX, flock
from time import time as now_epoch

from cryptography.fernet import InvalidToken

from app.core.exceptions import InsufficientHistory
from app.integrations.delta_exchange.authentication import IndiaApiAuth
from app.services import option_ticks
from app.services.tick_refresh import synchronize
from app.strategies.btc_atm_straddle import IST

BUCKET = timedelta(minutes=15)


def timestamps(start, end, warmup=False):
    return [
        (
            option_ticks.utc_time(start)
            - (option_ticks.FRESHNESS if warmup else timedelta()),
            option_ticks.utc_time(end),
        )
    ]


def timed_windows(start, end, rules, weekdays=range(7), *, root=None):
    has_deribit = option_ticks.has_deribit_file(root)
    for offset in range((end - start).days + 1):
        day = start + timedelta(days=offset)
        if day.weekday() in weekdays:
            entry = datetime.combine(day, rules.entry_time, IST)
            _, _, exit_epoch = option_ticks.session_schedule(
                day, rules.entry_time, rules, has_deribit_archive=has_deribit
            )
            exit_dt = datetime.fromtimestamp(exit_epoch, IST)
            yield entry - option_ticks.FRESHNESS, exit_dt


def grid_windows(start, end, entries, exits, weekdays=range(7), *, root=None):
    from scripts.sweep_straddle import EXPIRY_MINUTE, MINUTES, expiry_timestamp

    has_deribit = option_ticks.has_deribit_file(root)
    last_exit = max(exits)
    early = min(
        (entry for entry in entries if entry < MINUTES - EXPIRY_MINUTE), default=None
    )
    late = min(
        (entry for entry in entries if entry >= MINUTES - EXPIRY_MINUTE), default=None
    )
    for offset in range((end - start).days + 1):
        day = start + timedelta(days=offset)
        if day.weekday() not in weekdays:
            continue
        for expiry, entry_offset in ((day, late), (day + timedelta(days=1), early)):
            if entry_offset is None or entry_offset >= last_exit:
                continue
            first = option_ticks.utc_time(expiry_timestamp(expiry)) - timedelta(days=1)
            win_start = first + timedelta(minutes=entry_offset) - option_ticks.FRESHNESS
            win_end = first + timedelta(minutes=last_exit)
            if has_deribit and expiry < option_ticks.DERIBIT_CUTOFF_EXPIRY:
                exp_utc = option_ticks.utc_time(
                    datetime.combine(expiry, option_ticks.DERIBIT_EXPIRY, IST).timestamp()
                )
                if win_start + option_ticks.FRESHNESS >= exp_utc:
                    continue
                win_end = min(win_end, exp_utc)
            yield win_start, win_end


def utc_naive(stamp):
    return stamp.astimezone(UTC).replace(tzinfo=None) if stamp.tzinfo else stamp


def required_buckets(windows, cutoff):
    buckets = set()
    for start, end in windows:
        start = utc_naive(start)
        end = min(utc_naive(end), cutoff)
        if start >= end:
            continue
        first = start.replace(minute=start.minute // 15 * 15, second=0, microsecond=0)
        buckets.update(
            first + increment * BUCKET
            for increment in range(
                (end - first - timedelta(microseconds=1)) // BUCKET + 1
            )
        )
    return buckets


def report_dates(days):
    ranges = []
    for day in sorted(days):
        if ranges and day - ranges[-1][1] == timedelta(days=1):
            ranges[-1] = ranges[-1][0], day
        else:
            ranges.append((day, day))
    return ", ".join(
        f"{first}–{last}" if first != last else str(first) for first, last in ranges
    )


def missing_buckets(required, root=None, *, session_ends=None):
    try:
        store = option_ticks.connect(root)
    except InsufficientHistory:
        return required
    first, last = min(required), max(required) + BUCKET
    with closing(store):
        materialized = store.execute(
            "SELECT 1 FROM information_schema.tables WHERE table_schema = 'main' AND table_name = 'archive_buckets'"
        ).fetchone()
        query = (
            "SELECT bucket FROM archive_buckets WHERE bucket >= ? AND bucket < ?"
            if materialized
            else "SELECT DISTINCT time_bucket(INTERVAL '15 minutes', traded_at) FROM ticks "
            "WHERE traded_at >= ? AND traded_at < ?"
        )
        covered = {
            bucket for (bucket,) in store.execute(query, [first, last]).fetchall()
        }
        c_table = option_ticks.candles_table(store, "candles_1m")
        if c_table is not None:
            covered.update(
                bucket
                for (bucket,) in store.execute(
                    f"SELECT DISTINCT time_bucket(INTERVAL '15 minutes', time_utc) "
                    f"FROM {c_table} WHERE time_utc >= ? AND time_utc < ?",
                    [first, last],
                ).fetchall()
            )
        if option_ticks.has_legacy_archive(store):
            contracts_tbl = "deribit.contracts" if option_ticks.has_deribit(store) else "contracts"
            deribit_days = {
                d
                for (d,) in store.execute(
                    f"SELECT DISTINCT expiry FROM {contracts_tbl} WHERE expiry >= ? AND expiry <= ?",
                    [first.date() - timedelta(days=1), last.date() + timedelta(days=1)],
                ).fetchall()
            }
            covered.update(
                bucket
                for bucket in required
                if bucket.date() < option_ticks.DERIBIT_CUTOFF_EXPIRY
                and (bucket.date() in deribit_days or (bucket.date() + timedelta(days=1)) in deribit_days)
            )
        if session_ends:
            latest = option_ticks.coverage(store)[1]
            covered.difference_update(
                bucket for bucket, end in session_ends.items()
                if latest is None or latest < end
            )
    return required - covered


def _uncached_missing_dates(cache, candidate_dates: set) -> set:
    if not candidate_dates:
        return set()
    neg_file = cache / "unavailable_dates.json"
    if not neg_file.exists():
        return candidate_dates
    try:
        cached = json.loads(neg_file.read_text())
    except (OSError, ValueError):
        return candidate_dates
    now = now_epoch()
    recent_cutoff = (datetime.now(UTC) - timedelta(days=7)).date()
    needed = set()
    for day in candidate_dates:
        ts = cached.get(day.isoformat())
        ttl = 3600 if day >= recent_cutoff else 604800
        if not isinstance(ts, (int, float)) or (now - ts) >= ttl:
            needed.add(day)
    return needed


def _record_unavailable_dates(cache, checked_dates: set, still_missing_dates: set, *, short_ttl: bool = False) -> None:
    if not checked_dates:
        return
    neg_file = cache / "unavailable_dates.json"
    try:
        cached = json.loads(neg_file.read_text()) if neg_file.exists() else {}
    except (OSError, ValueError):
        cached = {}
    now = now_epoch()
    stamp = now - (604800 - 120) if short_ttl else now
    for day in checked_dates:
        key = day.isoformat()
        if day in still_missing_dates:
            cached[key] = stamp
        else:
            cached.pop(key, None)
    try:
        neg_file.write_text(json.dumps(cached))
    except OSError:
        pass


def check_tick_coverage(required, *, root=None, progress=lambda _: None, session_ends=None):
    progress("Checking imported trade coverage")
    if not required:
        raise InsufficientHistory(
            "No completed UTC trading intervals fall in the requested window."
        )
    cache = option_ticks.cache_directory(root)
    cache.mkdir(parents=True, exist_ok=True)
    with (cache / "refresh.lock").open("a") as lock:
        flock(lock, LOCK_EX)
        note = synchronize(cache, root=root)
        missing = missing_buckets(required, root, session_ends=session_ends)
        if missing:
            authorization = os.getenv("DELTA_HISTORY_AUTHORIZATION", "").strip()
            api_auth = None
            if not authorization and root is None:
                from app.services.delta_credentials import load_credentials

                try:
                    if credentials := load_credentials():
                        api_auth = IndiaApiAuth(*credentials)
                except InvalidToken:
                    note = "Re-enter the Delta key in Workspace Access (Sign In) after changing the operator token."
            candidate_dates = {
                point.date()
                for point in missing
                if point.date() >= option_ticks.DERIBIT_CUTOFF_EXPIRY
            }
            uncached_dates = _uncached_missing_dates(cache, candidate_dates)
            if (authorization or api_auth) and uncached_dates:
                progress("Checking Delta for missing trade exports")
                refresh_note = synchronize(
                    cache,
                    uncached_dates,
                    authorization,
                    root=root,
                    api_auth=api_auth,
                )
                note = " ".join(filter(None, (note, refresh_note)))
                missing = missing_buckets(required, root, session_ends=session_ends)
                still_missing = {
                    point.date()
                    for point in missing
                    if point.date() >= option_ticks.DERIBIT_CUTOFF_EXPIRY
                }
                _record_unavailable_dates(
                    cache,
                    uncached_dates,
                    still_missing,
                    short_ttl=bool(refresh_note),
                )
            elif not note and not candidate_dates:
                note = "Add a Delta API key in Settings or import exchange CSV/ZIP exports through options-data/inbox."
    return missing, note


def require_tick_coverage(windows, *, root=None, progress=lambda _: None):
    required = required_buckets(windows, option_ticks.closed_utc_cutoff())
    missing, note = check_tick_coverage(required, root=root, progress=progress)
    if missing:
        days = {point.date() for point in missing}
        raise InsufficientHistory(
            f"Trade data incomplete for {len(days)} UTC dates ({len(missing)} missing 15-minute intervals): "
            f"{report_dates(days)}. {note}".rstrip()
        )


def straddle_session_coverage(windows, *, root=None, progress=lambda _: None, cutoff=None):
    cutoff = cutoff if cutoff is not None else datetime.now(UTC).replace(tzinfo=None)
    sessions = [
        (
            (start + option_ticks.FRESHNESS).date(), utc_naive(end),
            required_buckets([(start, end)], cutoff) if utc_naive(end) <= cutoff else set(),
        )
        for start, end in windows
    ]
    required = {bucket for _, _, buckets in sessions for bucket in buckets}
    if not required:
        raise InsufficientHistory("No completed UTC trading intervals fall in the requested window.")
    session_ends = {}
    for _, end, buckets in sessions:
        if buckets:
            final = max(buckets)
            session_ends[final] = max(end, session_ends.get(final, end))
    missing, note = check_tick_coverage(
        required, root=root, progress=progress, session_ends=session_ends,
    )
    excluded = {day for day, _, buckets in sessions if not buckets or buckets & missing}
    if len(excluded) == len(sessions):
        raise InsufficientHistory(f"No sessions have complete trade data in the requested window. {note}".rstrip())
    return excluded, note
