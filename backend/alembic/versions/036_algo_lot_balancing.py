"""Add equal-premium total-lots balancing columns and enable on existing algos."""
import sqlalchemy as sa

from alembic import op

revision = "036"
down_revision = "035"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("algo_strategies", sa.Column("normalize_lots_enabled", sa.Boolean(), nullable=False, server_default=sa.true()))
    op.add_column("algo_strategies", sa.Column("total_lots", sa.Integer(), nullable=True))
    op.add_column("algo_strategies", sa.Column("normalize_price_source", sa.String(16), nullable=False, server_default="mark"))
    op.add_column("algo_trade_cycles", sa.Column("call_lots", sa.Integer(), nullable=True))
    op.add_column("algo_trade_cycles", sa.Column("put_lots", sa.Integer(), nullable=True))

    # Apply lot balancing cleanly to all existing algos preserving combined lot exposure.
    op.execute("UPDATE algo_strategies SET total_lots = lots_per_leg * 2 WHERE total_lots IS NULL")
    op.execute("UPDATE algo_trade_cycles SET call_lots = lots_per_leg, put_lots = lots_per_leg WHERE call_lots IS NULL AND put_lots IS NULL")


def downgrade():
    op.drop_column("algo_trade_cycles", "put_lots")
    op.drop_column("algo_trade_cycles", "call_lots")
    op.drop_column("algo_strategies", "normalize_price_source")
    op.drop_column("algo_strategies", "total_lots")
    op.drop_column("algo_strategies", "normalize_lots_enabled")
