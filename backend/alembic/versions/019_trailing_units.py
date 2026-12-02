"""Add trailing_activate_unit and trailing_offset_unit columns.

Revision ID: 019
Revises: 018
Create Date: 2026-12-02
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "019"
down_revision = "018"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("algo_strategies", sa.Column("trailing_activate_unit", sa.String(length=16), nullable=False, server_default="usd"))
    op.add_column("algo_strategies", sa.Column("trailing_offset_unit", sa.String(length=16), nullable=False, server_default="usd"))
    op.add_column("users", sa.Column("balance_protection_trail_activate_unit", sa.String(length=16), nullable=False, server_default="usd"))
    op.add_column("users", sa.Column("balance_protection_trail_offset_unit", sa.String(length=16), nullable=False, server_default="usd"))


def downgrade() -> None:
    op.drop_column("users", "balance_protection_trail_offset_unit")
    op.drop_column("users", "balance_protection_trail_activate_unit")
    op.drop_column("algo_strategies", "trailing_offset_unit")
    op.drop_column("algo_strategies", "trailing_activate_unit")
