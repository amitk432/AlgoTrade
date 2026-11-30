import sqlalchemy as sa

from alembic import op

revision = "010"
down_revision = "009"


def upgrade():
    op.create_table(
        "delta_trade_records",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("owner_key", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("delta_order_id", sa.String(length=64), nullable=False),
        sa.Column("symbol", sa.String(length=64), nullable=False),
        sa.Column("contract_type", sa.String(length=32), nullable=False, server_default="options"),
        sa.Column("side", sa.String(length=16), nullable=False),
        sa.Column("order_type", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("source", sa.String(length=32), nullable=False, server_default=""),
        sa.Column("state", sa.String(length=32), nullable=False, server_default="closed"),
        sa.Column("size", sa.Float(), nullable=False, server_default="0"),
        sa.Column("fill_price", sa.Float(), nullable=True),
        sa.Column("cashflow_usd", sa.Float(), nullable=True),
        sa.Column("gross_pnl_usd", sa.Float(), nullable=True),
        sa.Column("fees_usd", sa.Float(), nullable=True),
        sa.Column("net_pnl_usd", sa.Float(), nullable=True),
        sa.Column("trade_time_utc", sa.DateTime(timezone=True), nullable=True),
        sa.Column("trade_date_ist", sa.Date(), nullable=True),
        sa.Column("raw_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("owner_key", "delta_order_id", name="uq_delta_trade_owner_order"),
    )
    op.create_index("ix_delta_trade_records_owner_key", "delta_trade_records", ["owner_key"])
    op.create_index("ix_delta_trade_records_symbol", "delta_trade_records", ["symbol"])
    op.create_index("ix_delta_trade_records_trade_time_utc", "delta_trade_records", ["trade_time_utc"])
    op.create_index("ix_delta_trade_records_trade_date_ist", "delta_trade_records", ["trade_date_ist"])

    op.create_table(
        "algo_strategies",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("owner_key", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("strategy_type", sa.String(length=64), nullable=False, server_default="btc_atm_straddle"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("execution_mode", sa.String(length=16), nullable=False, server_default="paper"),
        sa.Column("symbol", sa.String(length=32), nullable=False, server_default="BTC"),
        sa.Column("expiry_mode", sa.String(length=24), nullable=False, server_default="daily"),
        sa.Column("entry_time_ist", sa.String(length=8), nullable=False, server_default="21:30"),
        sa.Column("exit_time_ist", sa.String(length=8), nullable=False, server_default="17:20"),
        sa.Column("exit_next_day", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("active_days_json", sa.String(length=64), nullable=False, server_default="[0,1,2,3,4,5,6]"),
        sa.Column("lots_per_leg", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("sideways_filter_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("max_spot_move_pct", sa.Float(), nullable=False, server_default="1.2"),
        sa.Column("min_combined_premium_usd", sa.Float(), nullable=False, server_default="0"),
        sa.Column("combined_stop_loss_usd", sa.Float(), nullable=False, server_default="50"),
        sa.Column("combined_take_profit_usd", sa.Float(), nullable=False, server_default="60"),
        sa.Column("trailing_sl_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("trailing_sl_activate_usd", sa.Float(), nullable=False, server_default="15"),
        sa.Column("trailing_sl_offset_usd", sa.Float(), nullable=False, server_default="10"),
        sa.Column("trailing_peak_pnl_usd", sa.Float(), nullable=True),
        sa.Column("trailing_floor_pnl_usd", sa.Float(), nullable=True),
        sa.Column("last_entered_date_ist", sa.String(length=16), nullable=True),
        sa.Column("last_run_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_status", sa.String(length=64), nullable=True),
        sa.Column("last_message", sa.String(length=512), nullable=True),
        sa.Column("total_runs", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_pnl_usd", sa.Float(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_algo_strategies_owner_key", "algo_strategies", ["owner_key"])

    op.create_table(
        "algo_execution_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("algo_id", sa.Integer(), sa.ForeignKey("algo_strategies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("owner_key", sa.String(length=64), nullable=False),
        sa.Column("event_type", sa.String(length=32), nullable=False),
        sa.Column("mode", sa.String(length=16), nullable=False, server_default="paper"),
        sa.Column("btc_spot_usd", sa.Float(), nullable=True),
        sa.Column("combined_pnl_usd", sa.Float(), nullable=True),
        sa.Column("details", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_algo_execution_logs_algo_id", "algo_execution_logs", ["algo_id"])
    op.create_index("ix_algo_execution_logs_owner_key", "algo_execution_logs", ["owner_key"])
    op.create_index("ix_algo_execution_logs_created_at", "algo_execution_logs", ["created_at"])


def downgrade():
    op.drop_table("algo_execution_logs")
    op.drop_table("algo_strategies")
    op.drop_table("delta_trade_records")
