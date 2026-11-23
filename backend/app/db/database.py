from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings

sessions = async_sessionmaker(
    create_async_engine(settings.database_url, poolclass=NullPool),
    expire_on_commit=False,
)
