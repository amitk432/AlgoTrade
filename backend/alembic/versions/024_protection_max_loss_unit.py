"""Add balance_protection_max_loss_unit to users.

Revision ID: 024
Revises: 023
Create Date: 2026-12-09
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "024"
down_revision = "023"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "balance_protection_max_loss_unit",
            sa.String(16),
            nullable=False,
            server_default="usd",
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "balance_protection_max_loss_unit")
