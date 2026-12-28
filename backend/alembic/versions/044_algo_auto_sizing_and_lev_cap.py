"""Add auto % capital sizing fields to algo_strategies and max_leverage_cap to users & algo_strategies."""
import sqlalchemy as sa

from alembic import op

revision = "044"
down_revision = "043"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("max_leverage_cap", sa.Integer(), nullable=True))

    op.add_column(
        "algo_strategies",
        sa.Column("sizing_mode", sa.String(length=16), nullable=False, server_default="fixed"),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("capital_allocation_pct", sa.Float(), nullable=True, server_default="75"),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("margin_buffer_pct", sa.Float(), nullable=False, server_default="5"),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("virtual_capital_usd", sa.Float(), nullable=True, server_default="1000"),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("capital_ceiling_usd", sa.Float(), nullable=True),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("max_total_lots", sa.Integer(), nullable=True),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("max_sl_risk_pct", sa.Float(), nullable=True),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("clamp_to_bid_depth", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("max_leverage_cap", sa.Integer(), nullable=True),
    )

    op.execute(
        "UPDATE algo_strategies SET sizing_mode = 'balanced' WHERE normalize_lots_enabled = true"
    )


def downgrade() -> None:
    op.drop_column("algo_strategies", "max_leverage_cap")
    op.drop_column("algo_strategies", "clamp_to_bid_depth")
    op.drop_column("algo_strategies", "max_sl_risk_pct")
    op.drop_column("algo_strategies", "max_total_lots")
    op.drop_column("algo_strategies", "capital_ceiling_usd")
    op.drop_column("algo_strategies", "virtual_capital_usd")
    op.drop_column("algo_strategies", "margin_buffer_pct")
    op.drop_column("algo_strategies", "capital_allocation_pct")
    op.drop_column("algo_strategies", "sizing_mode")
    op.drop_column("users", "max_leverage_cap")
