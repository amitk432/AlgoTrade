from alembic import op

revision = "005"
down_revision = "004"


def upgrade():
    for table in ("trades", "positions", "orders", "markets"):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")


def downgrade():
    pass
