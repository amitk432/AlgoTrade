from typing import Annotated

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import sessions


async def database():
    async with sessions.begin() as session:
        yield session

Database = Annotated[AsyncSession, Depends(database)]
