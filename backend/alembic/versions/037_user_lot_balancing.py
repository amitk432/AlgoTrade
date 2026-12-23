"""Add account-level lot_balancing_enabled master toggle on users."""
import sqlalchemy as sa

from alembic import op

revision = "037"
down_revision = "036"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("lot_balancing_enabled", sa.Boolean(), nullable=False, server_default=sa.true()))


def downgrade():
    op.drop_column("users", "lot_balancing_enabled")
