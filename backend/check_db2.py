import asyncio
import asyncpg
from pathlib import Path

# Load .env manually
env_path = Path(__file__).parent.parent / '.env'
env_vars = {}
with open(env_path) as f:
    for line in f:
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            key, value = line.split('=', 1)
            # Remove quotes
            value = value.strip('"\'')
            env_vars[key] = value

async def check_db():
    database_url = env_vars.get('DATABASE_URL')
    print(f"Connecting to: {database_url[:50]}...")
    conn = await asyncpg.connect(database_url)
    try:
        result = await conn.fetch('SELECT * FROM alembic_version')
        print('alembic_version:', result)
    except Exception as e:
        print('Error:', e)
    finally:
        await conn.close()

if __name__ == '__main__':
    asyncio.run(check_db())