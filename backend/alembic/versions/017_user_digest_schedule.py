"""Add per-user scheduled AI account digest email settings.

Revision ID: 017
Revises: 016
Create Date: 2026-12-01
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "017"
down_revision = "016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("digest_email_enabled", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("users", sa.Column("digest_interval_minutes", sa.Integer(), nullable=False, server_default="60"))
    op.add_column("users", sa.Column("digest_last_sent_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "digest_last_sent_at")
    op.drop_column("users", "digest_interval_minutes")
    op.drop_column("users", "digest_email_enabled")
