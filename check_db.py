import asyncio
import asyncpg
import os

async def check_db():
    database_url = os.getenv('DATABASE_URL')
    print(f"Connecting to: {database_url[:50]}...")
    conn = await asyncpg.connect(database_url)
    try:
        result = await conn.fetch('SELECT * FROM alembic_version')
        print('alembic_version:', result)
    except Exception as e:
        print('Error:', e)
    finally:
        await conn.close()

asyncio.run(check_db())