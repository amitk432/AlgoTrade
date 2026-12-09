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
            value = value.strip('"\'')
            env_vars[key] = value

async def check_db():
    database_url = env_vars.get('DATABASE_URL')
    print(f"Connecting to: {database_url[:50]}...")
    conn = await asyncpg.connect(database_url)
    try:
        # Check alembic_version
        result = await conn.fetch('SELECT * FROM alembic_version')
        print('alembic_version:', result)
        
        # Check all tables
        tables = await conn.fetch("""
            SELECT table_name FROM information_schema.tables 
            WHERE table_schema = 'public'
        """)
        print('Tables:', [t['table_name'] for t in tables])
        
        # Check alembic migration history
        try:
            history = await conn.fetch("SELECT * FROM alembic_version")
            print('Full alembic_version:', history)
        except Exception as e:
            print('Error fetching alembic_version:', e)
        
    except Exception as e:
        print('Error:', e)
    finally:
        await conn.close()

asyncio.run(check_db())