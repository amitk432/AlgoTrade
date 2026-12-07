"""Per-account trading permission (live trading OFF by default) and an audit log.

Existing accounts get `close_only`: protective reduce-only exits keep working, nothing new can be opened
until the owner explicitly enables live trading. Never migrates anyone to `live`.

Revision ID: 020
Revises: 019
Create Date: 2026-12-04
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "020"
down_revision = "019"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("trading_mode", sa.String(length=16), nullable=False, server_default="close_only"))
    op.add_column("users", sa.Column("balance_protection_position_key", sa.String(length=512), nullable=True))
    op.create_table(
        "audit_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True),
        sa.Column("owner_key", sa.String(length=64), nullable=False, index=True),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("detail", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("audit_events")
    op.drop_column("users", "balance_protection_position_key")
    op.drop_column("users", "trading_mode")
