"""Add extended trading defaults (leverage, margin/expiry mode, session times, fee bps) and update protection defaults.

Revision ID: 021
Revises: 020
Create Date: 2026-12-07
"""
from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "021"
down_revision = "020"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("default_leverage", sa.Integer(), nullable=False, server_default="50"))
    op.add_column("users", sa.Column("default_margin_mode", sa.String(length=16), nullable=False, server_default="portfolio"))
    op.add_column("users", sa.Column("default_expiry_mode", sa.String(length=16), nullable=False, server_default="daily"))
    op.add_column("users", sa.Column("default_entry_time_ist", sa.String(length=5), nullable=False, server_default="23:00"))
    op.add_column("users", sa.Column("default_exit_time_ist", sa.String(length=5), nullable=False, server_default="09:00"))
    op.add_column("users", sa.Column("default_fee_bps", sa.String(length=16), nullable=False, server_default="1.5"))

    # Update server defaults for new accounts to match recommended portfolio protection defaults
    op.alter_column("users", "balance_protection_enabled", server_default=sa.true())
    op.alter_column("users", "balance_protection_breakeven_enabled", server_default=sa.true())
    op.alter_column("users", "balance_protection_breakeven_activation_usd", server_default="20")
    op.alter_column("users", "balance_protection_breakeven_unit", server_default="percent")
    op.alter_column("users", "balance_protection_trailing_enabled", server_default=sa.true())
    op.alter_column("users", "balance_protection_trail_activation_usd", server_default="20")
    op.alter_column("users", "balance_protection_trail_activate_unit", server_default="percent")
    op.alter_column("users", "balance_protection_trail_offset_usd", server_default="50")
    op.alter_column("users", "balance_protection_trail_offset_unit", server_default="percent")


def downgrade() -> None:
    op.alter_column("users", "balance_protection_trail_offset_unit", server_default="usd")
    op.alter_column("users", "balance_protection_trail_offset_usd", server_default="10")
    op.alter_column("users", "balance_protection_trail_activate_unit", server_default="usd")
    op.alter_column("users", "balance_protection_trail_activation_usd", server_default="20")
    op.alter_column("users", "balance_protection_trailing_enabled", server_default=sa.false())
    op.alter_column("users", "balance_protection_breakeven_unit", server_default="usd")
    op.alter_column("users", "balance_protection_breakeven_activation_usd", server_default="10")
    op.alter_column("users", "balance_protection_breakeven_enabled", server_default=sa.false())
    op.alter_column("users", "balance_protection_enabled", server_default=sa.false())

    op.drop_column("users", "default_fee_bps")
    op.drop_column("users", "default_exit_time_ist")
    op.drop_column("users", "default_entry_time_ist")
    op.drop_column("users", "default_expiry_mode")
    op.drop_column("users", "default_margin_mode")
    op.drop_column("users", "default_leverage")
