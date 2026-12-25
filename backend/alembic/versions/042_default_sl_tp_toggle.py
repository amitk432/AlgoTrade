"""Automatic 50% SL / TP becomes optional, and equal-premium lot balancing is switched off, for every user.

Total order size is unchanged: with balancing off an algo trades lots_per_leg on each side.
"""
import sqlalchemy as sa

from alembic import op

revision = "042"
down_revision = "041"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("default_sl_tp_enabled", sa.Boolean(), server_default="false", nullable=False))
    op.alter_column("users", "lot_balancing_enabled", server_default="false")
    op.execute("UPDATE users SET lot_balancing_enabled = false WHERE lot_balancing_enabled")
    op.execute("UPDATE algo_strategies SET normalize_lots_enabled = false WHERE normalize_lots_enabled")


def downgrade() -> None:
    # Which accounts had balancing on is not kept, so only the default for new ones is restored.
    op.alter_column("users", "lot_balancing_enabled", server_default="true")
    op.drop_column("users", "default_sl_tp_enabled")
