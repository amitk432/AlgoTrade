"""Index the hot "latest snapshot for this account" lookup (owner_key = ? ORDER BY sampled_at DESC LIMIT n)."""
from alembic import op

revision = "026"
down_revision = "025"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "ix_active_trade_snapshots_owner_sampled", "active_trade_snapshots", ["owner_key", "sampled_at"], if_not_exists=True
    )


def downgrade() -> None:
    op.drop_index("ix_active_trade_snapshots_owner_sampled", table_name="active_trade_snapshots", if_exists=True)
