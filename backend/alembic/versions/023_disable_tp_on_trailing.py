"""Add disable_tp_on_trailing to algo_strategies.

Revision ID: 023
Revises: 022
Create Date: 2026-12-08
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "023"
down_revision = "022"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "algo_strategies",
        sa.Column("disable_tp_on_trailing", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("algo_strategies", "disable_tp_on_trailing")
