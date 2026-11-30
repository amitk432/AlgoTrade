import sqlalchemy as sa

from alembic import op

revision = "011"
down_revision = "010"


def upgrade():
    op.add_column("algo_strategies", sa.Column("leverage", sa.Integer(), nullable=False, server_default="100"))
    op.add_column("algo_strategies", sa.Column("margin_mode", sa.String(length=16), nullable=False, server_default="portfolio"))
    op.add_column("algo_strategies", sa.Column("move_sl_to_breakeven_usd", sa.Float(), nullable=False, server_default="15"))

    op.create_table(
        "algo_trade_cycles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("algo_id", sa.Integer(), sa.ForeignKey("algo_strategies.id", ondelete="CASCADE"), nullable=False),
        sa.Column("algo_name", sa.String(length=120), nullable=False),
        sa.Column("owner_key", sa.String(length=64), nullable=False),
        sa.Column("mode", sa.String(length=16), nullable=False, server_default="paper"),
        sa.Column("status", sa.String(length=16), nullable=False, server_default="open"),
        sa.Column("leverage", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("margin_mode", sa.String(length=16), nullable=False, server_default="portfolio"),
        sa.Column("entry_time_utc", sa.DateTime(timezone=True), nullable=False),
        sa.Column("exit_time_utc", sa.DateTime(timezone=True), nullable=True),
        sa.Column("entry_spot_usd", sa.Float(), nullable=True),
        sa.Column("exit_spot_usd", sa.Float(), nullable=True),
        sa.Column("starting_capital_usd", sa.Float(), nullable=True),
        sa.Column("ending_capital_usd", sa.Float(), nullable=True),
        sa.Column("capital_return_pct", sa.Float(), nullable=True),
        sa.Column("call_symbol", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("put_symbol", sa.String(length=64), nullable=False, server_default=""),
        sa.Column("lots_per_leg", sa.Integer(), nullable=False, server_default="100"),
        sa.Column("entry_combined_premium_usd", sa.Float(), nullable=True),
        sa.Column("exit_combined_premium_usd", sa.Float(), nullable=True),
        sa.Column("orders_json", sa.Text(), nullable=False, server_default="[]"),
        sa.Column("gross_pnl_usd", sa.Float(), nullable=False, server_default="0"),
        sa.Column("fees_usd", sa.Float(), nullable=False, server_default="0"),
        sa.Column("net_pnl_usd", sa.Float(), nullable=False, server_default="0"),
        sa.Column("peak_pnl_usd", sa.Float(), nullable=True),
        sa.Column("close_reason", sa.String(length=256), nullable=True),
    )
    op.create_index("ix_algo_trade_cycles_algo_id", "algo_trade_cycles", ["algo_id"])
    op.create_index("ix_algo_trade_cycles_owner_key", "algo_trade_cycles", ["owner_key"])
    op.create_index("ix_algo_trade_cycles_entry_time_utc", "algo_trade_cycles", ["entry_time_utc"])


def downgrade():
    op.drop_table("algo_trade_cycles")
    op.drop_column("algo_strategies", "move_sl_to_breakeven_usd")
    op.drop_column("algo_strategies", "margin_mode")
    op.drop_column("algo_strategies", "leverage")
