from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import sessions


async def database():
    async with sessions.begin() as session:
        yield session

# scope="function": commit before the reply is sent. FastAPI's default commits afterwards, so a client could be told
# "saved" and then not find the row, or never learn that the commit failed.
Database = Annotated[AsyncSession, Depends(database, scope="function")]
