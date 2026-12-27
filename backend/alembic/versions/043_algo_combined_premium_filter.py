"""Add optional combined premium filter columns to algo_strategies."""
import sqlalchemy as sa

from alembic import op

revision = "043"
down_revision = "042"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "algo_strategies",
        sa.Column("combined_prem_filter_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("max_combined_premium_usd", sa.Float(), nullable=True),
    )
    # Preserve behavior for any existing strategy that already configured a minimum combined premium.
    op.execute(
        "UPDATE algo_strategies SET combined_prem_filter_enabled = true WHERE min_combined_premium_usd > 0"
    )


def downgrade() -> None:
    op.drop_column("algo_strategies", "max_combined_premium_usd")
    op.drop_column("algo_strategies", "combined_prem_filter_enabled")
