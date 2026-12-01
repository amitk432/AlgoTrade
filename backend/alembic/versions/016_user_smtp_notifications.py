import sqlalchemy as sa

from alembic import op

revision = "016"
down_revision = "015"


def upgrade():
    op.add_column("users", sa.Column("smtp_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("users", sa.Column("smtp_host", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_port", sa.Integer(), nullable=False, server_default="587"))
    op.add_column("users", sa.Column("smtp_user", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_password_encrypted", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("smtp_from", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_to", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_use_tls", sa.Boolean(), nullable=False, server_default=sa.true()))


def downgrade():
    op.drop_column("users", "smtp_use_tls")
    op.drop_column("users", "smtp_to")
    op.drop_column("users", "smtp_from")
    op.drop_column("users", "smtp_password_encrypted")
    op.drop_column("users", "smtp_user")
    op.drop_column("users", "smtp_port")
    op.drop_column("users", "smtp_host")
    op.drop_column("users", "smtp_enabled")
