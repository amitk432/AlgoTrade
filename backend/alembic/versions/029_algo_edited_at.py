"""Record when a user last created or edited each algo (engine runs don't touch it); backfilled from created_at.

Also moves Gold algos off Portfolio margin, which Delta does not allow for Gold options (not reverted on downgrade).
"""
import sqlalchemy as sa

from alembic import op

revision = "029"
down_revision = "028"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("algo_strategies", sa.Column("edited_at", sa.DateTime(timezone=True), nullable=True))
    op.execute("UPDATE algo_strategies SET edited_at = created_at WHERE edited_at IS NULL")
    op.execute("UPDATE algo_strategies SET margin_mode = 'cross' WHERE symbol = 'XAUT' AND margin_mode = 'portfolio'")


def downgrade() -> None:
    op.drop_column("algo_strategies", "edited_at")
