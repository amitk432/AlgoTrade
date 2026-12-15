"""Create (or reset) a verified email/password demo user in a LOCAL SQLite database.

Usage (never point this at the shared Postgres; the script refuses anything but a sqlite URL):
    env -i PATH="$PATH" API_TOKEN=local DATABASE_URL=sqlite+aiosqlite:////abs/path/ui.db .venv/bin/python -m scripts.seed_local_demo

Login: DEMO_EMAIL / DEMO_PASSWORD below (local test values only).
"""

import asyncio
import os
import sys

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

DEMO_EMAIL = "demo@algotrade.test"
DEMO_PASSWORD = "GlassDemo-2026!"
DEMO_NAME = "Demo Trader"


async def main() -> None:
    url = os.environ.get("DATABASE_URL", "")
    if not url.startswith("sqlite"):
        sys.exit("Refusing to seed: DATABASE_URL must be a local sqlite database.")

    from app.repositories import user_repository
    from app.services import auth_service

    engine = create_async_engine(url)
    async with async_sessionmaker(engine, expire_on_commit=False)() as db:
        user = await user_repository.by_email(db, DEMO_EMAIL)
        pw_hash = auth_service.hash_password(DEMO_PASSWORD)
        if user is None:
            await user_repository.save(db, name=DEMO_NAME, email=DEMO_EMAIL, email_verified=True, password_hash=pw_hash)
            print("created", DEMO_EMAIL)
        else:
            user.password_hash, user.email_verified, user.name = pw_hash, True, DEMO_NAME
            print("reset", DEMO_EMAIL)
        await db.commit()
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
