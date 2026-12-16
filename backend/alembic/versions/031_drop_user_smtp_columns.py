"""Drop the retired per-user SMTP columns (the app sends all mail through one service since 030).

users.smtp_enabled stays: it is the "email alerts on" flag. Downgrade re-creates the columns empty;
the dropped values (incl. encrypted SMTP passwords) are not restored.
"""
import sqlalchemy as sa

from alembic import op

revision = "031"
down_revision = "030"
branch_labels = None
depends_on = None

_DROPPED = ("smtp_host", "smtp_port", "smtp_user", "smtp_password_encrypted", "smtp_from", "smtp_to", "smtp_use_tls")


def upgrade():
    for col in _DROPPED:
        op.drop_column("users", col)


def downgrade():
    op.add_column("users", sa.Column("smtp_host", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_port", sa.Integer(), nullable=False, server_default="587"))
    op.add_column("users", sa.Column("smtp_user", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_password_encrypted", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("smtp_from", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_to", sa.String(length=255), nullable=True))
    op.add_column("users", sa.Column("smtp_use_tls", sa.Boolean(), nullable=False, server_default=sa.true()))
