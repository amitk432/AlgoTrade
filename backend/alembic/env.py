import asyncio

from alembic import context
from app.db.database import sessions


def migrate(conn):
    context.configure(connection=conn)
    with context.begin_transaction():
        context.run_migrations()


async def main():
    async with sessions.kw["bind"].connect() as conn:
        await conn.run_sync(migrate)


asyncio.run(main())
