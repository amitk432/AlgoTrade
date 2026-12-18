import logging
from datetime import UTC, date, datetime
from hashlib import sha256
from json import dumps

from sqlalchemy import func, select
from sqlalchemy.orm import defer

from app.models.backtest_models import Backtest
from app.models.user_models import User

logger = logging.getLogger(__name__)


def _short_date(value: str | date | None) -> str:
    if not value:
        return "NA"
    if isinstance(value, str):
        try:
            d = date.fromisoformat(value[:10])
        except ValueError:
            return value[:10].replace("-", "")
    else:
        d = value
    return d.strftime("%d%b%y")


def compute_params_hash(mode: str, params: dict, *, data_end: str | None = None) -> str:
    canonical = {
        "mode": mode,
        "params": params,
        "data_end": data_end or "",
    }
    blob = dumps(canonical, sort_keys=True, default=str, separators=(",", ":"))
    return sha256(blob.encode()).hexdigest()


def generate_backtest_code(mode: str, params: dict, params_hash: str) -> str:
    start_s = _short_date(params.get("start_date"))
    end_s = _short_date(params.get("end_date"))
    suffix = params_hash[:4].upper()
    if mode == "automation":
        efrom = str(params.get("entry_from") or "09:00").replace(":", "")
        eto = str(params.get("exit_from") or params.get("exit_to") or "17:30").replace(":", "")
        step = params.get("step", 15)
        return f"AUTO-{start_s}-{end_s}-{efrom}to{eto}-{step}m-{suffix}"
    entry = str(params.get("entry_time") or "21:30").replace(":", "")
    lots = params.get("lot_size", 100)
    return f"MAN-{start_s}-{end_s}-{entry}-L{lots}-{suffix}"


def build_title(mode: str, params: dict) -> str:
    start_s = _short_date(params.get("start_date"))
    end_s = _short_date(params.get("end_date"))
    if mode == "automation":
        efrom = str(params.get("entry_from") or "09:00")
        ex = str(params.get("exit_from") or params.get("exit_to") or "17:30")
        step = params.get("step", 15)
        return f"{start_s}–{end_s} · {efrom}→{ex} ({step}m sweep)"
    entry = str(params.get("entry_time") or "21:30")
    ex = str(params.get("exit_time") or "17:30")
    lots = params.get("lot_size", 100)
    return f"{start_s}–{end_s} · {entry}→{ex} · {lots} lots"


async def recent(session):
    result = await session.scalars(
        select(Backtest)
        .options(defer(Backtest.result_json), defer(Backtest.runs_gz))
        .where(Backtest.mode != "mt5")
        .order_by(Backtest.id.desc())
        .limit(100)
    )
    return result.all()


async def find_by_hash(session, mode: str, params_hash: str) -> Backtest | None:
    stmt = (
        select(Backtest)
        .where(
            Backtest.mode == mode,
            Backtest.params_hash == params_hash,
            Backtest.result_json.is_not(None),
        )
        .order_by(Backtest.id.desc())
        .limit(1)
    )
    return await session.scalar(stmt)


async def by_code(session, backtest_code: str, *, include_blobs: bool = True) -> Backtest | None:
    stmt = select(Backtest).where(Backtest.backtest_code == backtest_code, Backtest.mode != "mt5")
    if not include_blobs:
        stmt = stmt.options(defer(Backtest.result_json), defer(Backtest.runs_gz))
    return await session.scalar(stmt)


async def code_exists(session, backtest_code: str) -> bool:
    return (
        await session.scalar(
            select(Backtest.id).where(Backtest.backtest_code == backtest_code).limit(1)
        )
    ) is not None


async def ensure_unique_code(session, base_code: str) -> str:
    if not await code_exists(session, base_code):
        return base_code
    for idx in range(2, 100):
        candidate = f"{base_code}-{idx}"
        if not await code_exists(session, candidate):
            return candidate
    stamp = datetime.now(UTC).strftime("%H%M%S")
    return f"{base_code}-{stamp}"


def owner_clause(account):
    """Only the creator may delete a saved backtest; the headless operator (account None) owns rows with no user."""
    return Backtest.user_id == account.id if account is not None else Backtest.user_id.is_(None)


def is_owner(row: Backtest, account) -> bool:
    return row.user_id == (account.id if account is not None else None)


# A 212 MB result once took the 1 GB production box down when opened; normal runs are about 1 MB.
MAX_OPEN_RESULT_BYTES = 25 * 1024 * 1024


class RunTooLarge(Exception):
    """The saved result is too big to load into memory on this server."""


async def shared_by_code(session, backtest_code: str, *, include_blobs: bool = True) -> Backtest | None:
    """Saved runs are shared: any signed-in user can open any run by its code."""
    if include_blobs:
        size = await session.scalar(
            select(func.octet_length(Backtest.result_json)).where(Backtest.backtest_code == backtest_code, Backtest.mode != "mt5")
        )
        if size and size > MAX_OPEN_RESULT_BYTES:
            raise RunTooLarge(backtest_code)
    stmt = select(Backtest).where(Backtest.backtest_code == backtest_code, Backtest.mode != "mt5").options(defer(Backtest.runs_gz))
    if include_blobs:
        # Check again in the read itself in case a rerun replaced the result.
        stmt = stmt.where(func.coalesce(func.octet_length(Backtest.result_json), 0) <= MAX_OPEN_RESULT_BYTES)
    else:
        stmt = stmt.options(defer(Backtest.result_json))
    return await session.scalar(stmt)


async def owned_by_code(
    session, backtest_code: str, account, *, include_blobs: bool = True
) -> Backtest | None:
    stmt = select(Backtest).where(Backtest.backtest_code == backtest_code, Backtest.mode != "mt5", owner_clause(account))
    if not include_blobs:
        stmt = stmt.options(defer(Backtest.result_json), defer(Backtest.runs_gz))
    return await session.scalar(stmt)


async def list_saved(
    session, *, mode: str | None = None, symbol: str | None = None, limit: int = 50
) -> list[Backtest]:
    stmt = (
        select(Backtest)
        .options(defer(Backtest.result_json), defer(Backtest.runs_gz))
        .where(Backtest.backtest_code.is_not(None), Backtest.result_json.is_not(None), Backtest.mode != "mt5")
        .order_by(Backtest.created_at.desc(), Backtest.id.desc())
        .limit(limit)
    )
    if mode:
        stmt = stmt.where(Backtest.mode == mode)
    if symbol:
        stmt = stmt.where(Backtest.symbol == symbol)
    return list((await session.scalars(stmt)).all())


async def creators_by_user_id(session, user_ids: set[int]) -> dict[int, dict[str, str | None]]:
    """Resolve user display name and avatar_url for saved-run attribution."""
    if not user_ids:
        return {}
    rows = (
        await session.execute(
            select(User.id, User.name, User.avatar_url).where(User.id.in_(user_ids))
        )
    ).all()
    return {
        int(uid): {"name": name, "avatar_url": avatar_url}
        for uid, name, avatar_url in rows
    }


def run_by_payload(user_id: int | None, creators: dict[int, dict[str, str | None]]) -> dict[str, str | None]:
    if user_id is not None and user_id in creators:
        return creators[user_id]
    if user_id is None:
        return {"name": "Workspace Operator", "avatar_url": None}
    return {"name": f"User #{user_id}", "avatar_url": None}


async def save(session, **values):
    """Persist a run. Results over MAX_OPEN_RESULT_BYTES are not saved: nobody could open them again."""
    payload = values.get("result_json") or ""
    if len(payload) > MAX_OPEN_RESULT_BYTES or (not payload.isascii() and len(payload.encode()) > MAX_OPEN_RESULT_BYTES):
        logger.warning("Not saving backtest %s: result is too large to reopen", values.get("backtest_code"))
        return None
    row = Backtest(**values)
    session.add(row)
    await session.flush()
    return row
