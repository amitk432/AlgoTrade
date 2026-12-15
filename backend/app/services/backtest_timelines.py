"""Spool one replay day at a time, then commit details with their parent run."""
import gzip
import json
from datetime import date
from typing import BinaryIO

from sqlalchemy import insert, select

from app.models.backtest_models import Backtest, BacktestTimeline


class TimelineWriter:
    def __init__(self, file: BinaryIO):
        self.file = file
        self.index: list[tuple[date, int]] = []

    def append(self, day: str, bars: list) -> None:
        compressed = gzip.compress(json.dumps(bars, separators=(",", ":")).encode(), compresslevel=1)
        self.file.write(compressed)
        self.index.append((date.fromisoformat(day), len(compressed)))

    async def save(self, db, run_id: int) -> None:
        self.file.seek(0)
        stmt = insert(BacktestTimeline)
        for offset in range(0, len(self.index), 32):
            await db.execute(stmt, [
                {"backtest_id": run_id, "day": day, "bars_gz": self.file.read(length)}
                for day, length in self.index[offset:offset + 32]
            ])


async def read_day(db, code: str, day: date) -> bytes | None:
    # As with saved summaries, any authenticated workspace member can open a run.
    return await db.scalar(
        select(BacktestTimeline.bars_gz)
        .join(Backtest)
        .where(Backtest.backtest_code == code, BacktestTimeline.day == day)
    )
