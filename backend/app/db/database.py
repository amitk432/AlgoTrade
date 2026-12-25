import os

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import normalize_async_db_url, settings

ASYNC_DB_URL, ASYNC_CONNECT_ARGS = normalize_async_db_url(settings.database_url)
_ENGINE_KW: dict = (
    {
        "pool_size": 3,
        "max_overflow": 3,
        "pool_pre_ping": True,
        "pool_recycle": 300,
    }
    if os.getenv("DB_USE_POOL") == "1"
    else {"poolclass": NullPool}
)
engine = create_async_engine(
    ASYNC_DB_URL,
    connect_args=ASYNC_CONNECT_ARGS,
    **_ENGINE_KW,
)
if engine.dialect.name == "sqlite":
    @event.listens_for(engine.sync_engine, "connect")
    def _configure_sqlite_pragmas(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

sessions = async_sessionmaker(engine, expire_on_commit=False)


def create_direct_engine():
    url, args = normalize_async_db_url(settings.direct_url or settings.database_url)
    args.pop("command_timeout", None)  # migrations may legitimately run for minutes
    return create_async_engine(url, poolclass=NullPool, connect_args=args)


LOCK_PROTECTION = 1
LOCK_ALGO = 2


async def try_xact_lock(db, namespace: int, key: int) -> bool:
    """Non-blocking per-row guard held until the transaction ends; False means an overlapping tick owns it."""
    if db.bind.dialect.name != "postgresql":
        return True
    return bool(await db.scalar(text("SELECT pg_try_advisory_xact_lock(:ns, :key)"), {"ns": namespace, "key": key}))
