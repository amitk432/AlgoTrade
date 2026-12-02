"""Add breakeven_unit and balance_protection_breakeven_unit columns.

Revision ID: 018
Revises: 017
Create Date: 2026-12-02
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "018"
down_revision = "017"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("algo_strategies", sa.Column("breakeven_unit", sa.String(length=16), nullable=False, server_default="usd"))
    op.add_column("users", sa.Column("balance_protection_breakeven_unit", sa.String(length=16), nullable=False, server_default="usd"))


def downgrade() -> None:
    op.drop_column("users", "balance_protection_breakeven_unit")
    op.drop_column("algo_strategies", "breakeven_unit")
