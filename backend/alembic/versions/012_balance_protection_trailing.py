import sqlalchemy as sa

from alembic import op

revision = "012"
down_revision = "011"


def upgrade():
    op.add_column(
        "users",
        sa.Column("balance_protection_trailing_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_trail_activation_usd", sa.String(length=32), nullable=False, server_default="15"),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_breakeven_profit_usd", sa.String(length=32), nullable=False, server_default="2"),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_trail_offset_usd", sa.String(length=32), nullable=False, server_default="10"),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_peak_pnl_usd", sa.Float(), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_locked_floor_usd", sa.Float(), nullable=True),
    )


def downgrade():
    op.drop_column("users", "balance_protection_locked_floor_usd")
    op.drop_column("users", "balance_protection_peak_pnl_usd")
    op.drop_column("users", "balance_protection_trail_offset_usd")
    op.drop_column("users", "balance_protection_breakeven_profit_usd")
    op.drop_column("users", "balance_protection_trail_activation_usd")
    op.drop_column("users", "balance_protection_trailing_enabled")
