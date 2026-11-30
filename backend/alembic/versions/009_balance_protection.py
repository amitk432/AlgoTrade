import sqlalchemy as sa

from alembic import op

revision = "009"
down_revision = "008"


def upgrade():
    op.add_column(
        "users",
        sa.Column("balance_protection_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_max_loss_usd", sa.String(length=32), nullable=False, server_default="50"),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_last_triggered_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("balance_protection_last_reason", sa.String(length=512), nullable=True),
    )


def downgrade():
    op.drop_column("users", "balance_protection_last_reason")
    op.drop_column("users", "balance_protection_last_triggered_at")
    op.drop_column("users", "balance_protection_max_loss_usd")
    op.drop_column("users", "balance_protection_enabled")
