from datetime import UTC, date, datetime
from hashlib import sha256
from json import dumps

from sqlalchemy import select

from app.models.backtest_models import Backtest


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
        select(Backtest).order_by(Backtest.id.desc()).limit(100)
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


async def by_code(session, backtest_code: str) -> Backtest | None:
    return await session.scalar(
        select(Backtest).where(Backtest.backtest_code == backtest_code)
    )


async def ensure_unique_code(session, base_code: str) -> str:
    existing = await by_code(session, base_code)
    if existing is None:
        return base_code
    for idx in range(2, 100):
        candidate = f"{base_code}-{idx}"
        if await by_code(session, candidate) is None:
            return candidate
    stamp = datetime.now(UTC).strftime("%H%M%S")
    return f"{base_code}-{stamp}"


def owner_clause(account):
    """Saved backtests belong to their creator; the headless operator (account None) owns rows with no user."""
    return Backtest.user_id == account.id if account is not None else Backtest.user_id.is_(None)


async def owned_by_code(session, backtest_code: str, account) -> Backtest | None:
    return await session.scalar(
        select(Backtest).where(Backtest.backtest_code == backtest_code, owner_clause(account))
    )


async def list_saved(session, account, *, mode: str | None = None, limit: int = 50) -> list[Backtest]:
    stmt = (
        select(Backtest)
        .where(Backtest.backtest_code.is_not(None), Backtest.result_json.is_not(None), owner_clause(account))
        .order_by(Backtest.created_at.desc(), Backtest.id.desc())
        .limit(limit)
    )
    if mode:
        stmt = stmt.where(Backtest.mode == mode)
    return list((await session.scalars(stmt)).all())


async def save(session, **values):
    row = Backtest(**values)
    session.add(row)
    await session.flush()
    return row
