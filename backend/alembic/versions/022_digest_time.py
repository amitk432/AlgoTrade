"""Add digest_time_ist (default 09:00 IST) to users for scheduled morning digests.

Revision ID: 022
Revises: 021
Create Date: 2026-12-07
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "022"
down_revision = "021"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("digest_time_ist", sa.String(length=5), nullable=False, server_default="09:00"))


def downgrade() -> None:
    op.drop_column("users", "digest_time_ist")
