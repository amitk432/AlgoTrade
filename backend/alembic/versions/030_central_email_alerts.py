"""Central email service: alerts are on by default and go to each account's own email.

users.smtp_enabled now means "email alerts enabled". Accounts that never set up per-user SMTP had alerts off only
because they had no SMTP server; turn those on. Accounts that set up SMTP keep their explicit on/off choice.
The retired per-user SMTP columns are left in place (no longer read or written) for a later, approved cleanup.
"""
import sqlalchemy as sa

from alembic import op

revision = "030"
down_revision = "029"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column("users", "smtp_enabled", server_default=sa.true())
    op.execute("UPDATE users SET smtp_enabled = true WHERE smtp_host IS NULL AND smtp_enabled = false")


def downgrade():
    op.alter_column("users", "smtp_enabled", server_default=sa.false())
