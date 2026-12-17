"""Remove account and strategy margin-mode selection columns.

Revision ID: 032
Revises: 031
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "032"
down_revision = "031"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_column("algo_trade_cycles", "margin_mode")
    op.drop_column("algo_strategies", "margin_mode")
    op.drop_column("users", "default_margin_mode")


def downgrade() -> None:
    op.add_column("users", sa.Column("default_margin_mode", sa.String(length=16), nullable=False, server_default="portfolio"))
    op.add_column("algo_strategies", sa.Column("margin_mode", sa.String(length=16), nullable=False, server_default="portfolio"))
    op.add_column("algo_trade_cycles", sa.Column("margin_mode", sa.String(length=16), nullable=False, server_default="portfolio"))
