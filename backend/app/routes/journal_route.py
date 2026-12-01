from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import desc, select

from app.core.security import Account
from app.db.dependencies import Database
from app.models.journal_models import JournalEntry
from app.services.portfolio_services import owner_key_for

router = APIRouter(prefix="/journal")


class JournalEntryPayload(BaseModel):
    trade_date: str = Field(min_length=4, max_length=16)
    symbol: str = Field(default="BTC-STRADDLE", min_length=1, max_length=64)
    direction: Literal["short", "long", "neutral"] = "short"
    strategy_tag: str = Field(default="atm_straddle", max_length=64)
    mistake_tag: str = Field(default="none", max_length=64)
    pnl_usd: float | None = None
    entry_rationale: str = Field(default="", max_length=4000)
    exit_rationale: str = Field(default="", max_length=4000)
    lessons_learned: str = Field(default="", max_length=4000)


def _serialize(entry: JournalEntry) -> dict:
    return {
        "id": entry.id,
        "trade_date": entry.trade_date,
        "symbol": entry.symbol,
        "direction": entry.direction,
        "strategy_tag": entry.strategy_tag,
        "mistake_tag": entry.mistake_tag,
        "pnl_usd": entry.pnl_usd,
        "entry_rationale": entry.entry_rationale,
        "exit_rationale": entry.exit_rationale,
        "lessons_learned": entry.lessons_learned,
        "created_at": entry.created_at.isoformat() if entry.created_at else None,
        "updated_at": entry.updated_at.isoformat() if entry.updated_at else None,
    }


@router.get("")
async def list_journal_entries(account: Account, db: Database):
    owner_key = owner_key_for(account)
    rows = list(
        (
            await db.scalars(
                select(JournalEntry)
                .where(JournalEntry.owner_key == owner_key)
                .order_by(desc(JournalEntry.trade_date), desc(JournalEntry.id))
                .limit(200)
            )
        ).all()
    )
    return {"entries": [_serialize(r) for r in rows]}


@router.post("", status_code=201)
async def create_journal_entry(payload: JournalEntryPayload, account: Account, db: Database):
    owner_key = owner_key_for(account)
    entry = JournalEntry(
        owner_key=owner_key,
        user_id=account.id if account else None,
        trade_date=payload.trade_date.strip(),
        symbol=payload.symbol.strip(),
        direction=payload.direction,
        strategy_tag=payload.strategy_tag.strip() or "atm_straddle",
        mistake_tag=payload.mistake_tag.strip() or "none",
        pnl_usd=payload.pnl_usd,
        entry_rationale=payload.entry_rationale.strip(),
        exit_rationale=payload.exit_rationale.strip(),
        lessons_learned=payload.lessons_learned.strip(),
    )
    db.add(entry)
    await db.flush()
    return _serialize(entry)


@router.put("/{entry_id}")
async def update_journal_entry(entry_id: int, payload: JournalEntryPayload, account: Account, db: Database):
    owner_key = owner_key_for(account)
    entry = await db.scalar(
        select(JournalEntry).where(JournalEntry.id == entry_id, JournalEntry.owner_key == owner_key)
    )
    if entry is None:
        raise HTTPException(404, "Journal entry not found.")
    entry.trade_date = payload.trade_date.strip()
    entry.symbol = payload.symbol.strip()
    entry.direction = payload.direction
    entry.strategy_tag = payload.strategy_tag.strip() or "atm_straddle"
    entry.mistake_tag = payload.mistake_tag.strip() or "none"
    entry.pnl_usd = payload.pnl_usd
    entry.entry_rationale = payload.entry_rationale.strip()
    entry.exit_rationale = payload.exit_rationale.strip()
    entry.lessons_learned = payload.lessons_learned.strip()
    await db.flush()
    return _serialize(entry)


@router.delete("/{entry_id}")
async def delete_journal_entry(entry_id: int, account: Account, db: Database):
    owner_key = owner_key_for(account)
    entry = await db.scalar(
        select(JournalEntry).where(JournalEntry.id == entry_id, JournalEntry.owner_key == owner_key)
    )
    if entry is None:
        raise HTTPException(404, "Journal entry not found.")
    await db.delete(entry)
    await db.flush()
    return {"deleted": True, "id": entry_id}
