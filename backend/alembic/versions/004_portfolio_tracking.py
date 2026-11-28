import sqlalchemy as sa

from alembic import op

revision = "004"
down_revision = "003"


def upgrade():
    op.create_table(
        "portfolio_daily_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("owner_key", sa.String(64), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("snapshot_date", sa.Date(), nullable=False),
        sa.Column("opening_balance_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("closing_balance_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("deposits_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("trading_cashflow_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("settlements_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("gross_realized_pnl_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("fees_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("net_realized_pnl_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("trade_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("wins", sa.Integer(), server_default="0", nullable=False),
        sa.Column("losses", sa.Integer(), server_default="0", nullable=False),
        sa.Column("trades_json", sa.Text(), server_default="[]", nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("owner_key", "snapshot_date", name="uq_portfolio_daily_owner_date"),
    )
    op.create_index("ix_portfolio_daily_snapshots_owner_key", "portfolio_daily_snapshots", ["owner_key"])
    op.create_index("ix_portfolio_daily_snapshots_snapshot_date", "portfolio_daily_snapshots", ["snapshot_date"])

    op.create_table(
        "active_trade_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("owner_key", sa.String(64), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("sampled_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("trade_date_ist", sa.Date(), nullable=False),
        sa.Column("total_balance_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("total_unrealized_pnl_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("realized_today_usd", sa.Float(), server_default="0", nullable=False),
        sa.Column("net_delta", sa.Float(), server_default="0", nullable=False),
        sa.Column("btc_spot_usd", sa.Float(), nullable=True),
        sa.Column("positions_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("positions_json", sa.Text(), server_default="[]", nullable=False),
    )
    op.create_index("ix_active_trade_snapshots_owner_key", "active_trade_snapshots", ["owner_key"])
    op.create_index("ix_active_trade_snapshots_sampled_at", "active_trade_snapshots", ["sampled_at"])
    op.create_index("ix_active_trade_snapshots_trade_date_ist", "active_trade_snapshots", ["trade_date_ist"])

    op.create_table(
        "live_option_candles_1m",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("expiry", sa.Date(), nullable=False),
        sa.Column("symbol", sa.String(64), nullable=False),
        sa.Column("side", sa.String(4), nullable=False),
        sa.Column("strike", sa.Float(), nullable=False),
        sa.Column("candle_type", sa.String(16), server_default="mark", nullable=False),
        sa.Column("time_utc", sa.DateTime(timezone=False), nullable=False),
        sa.Column("open", sa.Float(), nullable=False),
        sa.Column("close", sa.Float(), nullable=False),
        sa.Column("spot_close", sa.Float(), nullable=True),
        sa.UniqueConstraint("symbol", "candle_type", "time_utc", name="uq_live_candle_sym_type_ts"),
    )
    op.create_index("ix_live_option_candles_1m_expiry", "live_option_candles_1m", ["expiry"])
    op.create_index("ix_live_option_candles_1m_symbol", "live_option_candles_1m", ["symbol"])
    op.create_index("ix_live_option_candles_1m_time_utc", "live_option_candles_1m", ["time_utc"])


def downgrade():
    op.drop_table("live_option_candles_1m")
    op.drop_table("active_trade_snapshots")
    op.drop_table("portfolio_daily_snapshots")
