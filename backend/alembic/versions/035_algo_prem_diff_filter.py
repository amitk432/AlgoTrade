"""Add ATM leg premium-difference pre-entry balance filter columns."""
import sqlalchemy as sa

from alembic import op

revision = "035"
down_revision = "034"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("algo_strategies", sa.Column("prem_diff_filter_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("algo_strategies", sa.Column("max_prem_diff_pct", sa.Float(), nullable=False, server_default="10.0"))
    op.add_column("algo_strategies", sa.Column("prem_diff_scan_before_minutes", sa.Integer(), nullable=False, server_default="30"))
    op.add_column("algo_strategies", sa.Column("prem_diff_enter_on_timeout", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("algo_strategies", sa.Column("prem_diff_price_source", sa.String(16), nullable=False, server_default="mark"))


def downgrade():
    for column in (
        "prem_diff_price_source",
        "prem_diff_enter_on_timeout",
        "prem_diff_scan_before_minutes",
        "max_prem_diff_pct",
        "prem_diff_filter_enabled",
    ):
        op.drop_column("algo_strategies", column)
