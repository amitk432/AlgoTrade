import sqlalchemy as sa

from alembic import op

revision = "001"
down_revision = None


def upgrade():
    op.create_table(
        "users",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String, nullable=False, unique=False),
    )
    op.create_table(
        "markets",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("symbol", sa.String, nullable=False, unique=False),
        sa.Column("price", sa.Float, nullable=False, unique=False),
    )
    op.create_table(
        "strategys",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("name", sa.String, nullable=False, unique=False),
        sa.Column("kind", sa.String, nullable=False, unique=False),
    )
    op.create_table(
        "orders",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("symbol", sa.String, nullable=False, unique=False),
        sa.Column("side", sa.String, nullable=False, unique=False),
        sa.Column("quantity", sa.Float, nullable=False, unique=False),
        sa.Column("price", sa.Float, nullable=False, unique=False),
    )
    op.create_table(
        "positions",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("symbol", sa.String, nullable=False, unique=True),
        sa.Column("quantity", sa.Float, nullable=False, unique=False),
    )
    op.create_table(
        "trades",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("order_id", sa.Integer, nullable=False, unique=False),
        sa.Column("symbol", sa.String, nullable=False, unique=False),
        sa.Column("quantity", sa.Float, nullable=False, unique=False),
        sa.Column("price", sa.Float, nullable=False, unique=False),
        sa.Column("side", sa.String, nullable=False, unique=False),
    )
    op.create_table(
        "backtests",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("strategy_id", sa.Integer, nullable=False, unique=False),
        sa.Column("symbol", sa.String, nullable=False, unique=False),
        sa.Column("return_pct", sa.Float, nullable=False, unique=False),
        sa.Column("drawdown_pct", sa.Float, nullable=False, unique=False),
    )


def downgrade():
    op.drop_table("backtests")
    op.drop_table("trades")
    op.drop_table("positions")
    op.drop_table("orders")
    op.drop_table("strategys")
    op.drop_table("markets")
    op.drop_table("users")
