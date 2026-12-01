import sqlalchemy as sa

from alembic import op

revision = "015"
down_revision = "014"


def upgrade():
    op.add_column(
        "users",
        sa.Column(
            "balance_protection_breakeven_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "balance_protection_breakeven_activation_usd",
            sa.String(length=32),
            nullable=False,
            server_default="10",
        ),
    )
    op.add_column(
        "algo_strategies",
        sa.Column(
            "breakeven_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "algo_strategies",
        sa.Column(
            "breakeven_buffer_usd",
            sa.Float(),
            nullable=False,
            server_default="1.0",
        ),
    )


def downgrade():
    op.drop_column("algo_strategies", "breakeven_buffer_usd")
    op.drop_column("algo_strategies", "breakeven_enabled")
    op.drop_column("users", "balance_protection_breakeven_activation_usd")
    op.drop_column("users", "balance_protection_breakeven_enabled")
