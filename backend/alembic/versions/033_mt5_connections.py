"""Add private MT5 account connections and live candle storage.

Revision ID: 033
Revises: 032
"""

import sqlalchemy as sa

from alembic import op

revision = "033"
down_revision = "032"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "mt5_connections",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("broker", sa.String(80), nullable=False),
        sa.Column("server", sa.String(128), nullable=False),
        sa.Column("login_hint", sa.String(24), nullable=False),
        sa.Column("credentials_encrypted", sa.Text(), nullable=True),
        sa.Column("token_hash", sa.String(64), unique=True, nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("symbols", sa.JSON(), nullable=False),
        sa.Column("timeframe", sa.String(4), nullable=False),
        sa.Column("history_days", sa.Integer(), nullable=False),
        sa.Column("cursor", sa.JSON(), nullable=False),
        sa.Column("market", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("error_code", sa.String(40), nullable=True),
        sa.Column("last_seen", sa.BigInteger(), nullable=True),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
    )
    op.create_index("ix_mt5_connections_user_id", "mt5_connections", ["user_id"])
    op.create_table(
        "mt5_market_bars",
        sa.Column(
            "connection_id",
            sa.String(36),
            sa.ForeignKey("mt5_connections.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("symbol", sa.String(32), primary_key=True),
        sa.Column("timeframe", sa.String(4), primary_key=True),
        sa.Column("time", sa.BigInteger(), primary_key=True),
        *[
            sa.Column(name, sa.Float(), nullable=False)
            for name in ("open", "high", "low", "close")
        ],
        *[
            sa.Column(name, sa.BigInteger(), nullable=False)
            for name in ("tick_volume", "spread", "real_volume")
        ],
    )

    op.create_table(
        "mt5_algos",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "connection_id",
            sa.String(36),
            sa.ForeignKey("mt5_connections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("symbol", sa.String(32), nullable=False),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("mode", sa.String(8), nullable=False),
        sa.Column("magic", sa.BigInteger(), unique=True, nullable=False),
        sa.Column("config", sa.JSON(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("last_bar", sa.BigInteger(), nullable=True),
        sa.Column("paper_cash", sa.String(48), nullable=False),
        sa.Column("position", sa.JSON(), nullable=True),
        sa.Column("reconcile_state", sa.String(24), nullable=False),
        sa.Column("reconciled_at", sa.BigInteger(), nullable=True),
        sa.Column("error_code", sa.String(48), nullable=True),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
    )
    op.create_unique_constraint("uq_mt5_algo_symbol_mode", "mt5_algos", ["connection_id", "symbol", "mode"])
    op.create_index("ix_mt5_algos_connection_id", "mt5_algos", ["connection_id"])
    op.create_table(
        "mt5_intents",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "algo_id",
            sa.String(36),
            sa.ForeignKey("mt5_algos.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("action", sa.String(16), nullable=False),
        sa.Column("signal_time", sa.BigInteger(), nullable=False),
        sa.Column("created_at", sa.BigInteger(), nullable=False),
        sa.Column("expires_at", sa.BigInteger(), nullable=False),
        sa.Column("manual", sa.Boolean(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("claimed_at", sa.BigInteger(), nullable=True),
        sa.Column("claim_hash", sa.String(64), nullable=True),
        sa.Column("result", sa.JSON(), nullable=True),
    )
    op.create_index("ix_mt5_intents_algo_id", "mt5_intents", ["algo_id"])
    op.create_table(
        "mt5_algo_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "algo_id",
            sa.String(36),
            sa.ForeignKey("mt5_algos.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("time", sa.BigInteger(), nullable=False),
        sa.Column("kind", sa.String(32), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
    )
    op.create_index("ix_mt5_algo_events_algo_id", "mt5_algo_events", ["algo_id"])


def downgrade():
    op.drop_table("mt5_algo_events")
    op.drop_table("mt5_intents")
    op.drop_table("mt5_algos")
    op.drop_table("mt5_market_bars")
    op.drop_index("ix_mt5_connections_user_id", table_name="mt5_connections")
    op.drop_table("mt5_connections")
