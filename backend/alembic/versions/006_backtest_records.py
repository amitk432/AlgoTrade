import sqlalchemy as sa
from sqlalchemy import DateTime, Float, Integer, LargeBinary, func

from alembic import op

revision = "006"
down_revision = "005"


def upgrade():
    op.add_column("backtests", sa.Column("backtest_code", sa.String(64), nullable=True))
    op.add_column("backtests", sa.Column("mode", sa.String(16), nullable=False, server_default="manual"))
    op.add_column("backtests", sa.Column("params_hash", sa.String(64), nullable=True))
    op.add_column("backtests", sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True))
    op.add_column("backtests", sa.Column("title", sa.String(200), nullable=True))
    op.add_column("backtests", sa.Column("params_json", sa.Text(), nullable=True))
    op.add_column("backtests", sa.Column("result_json", sa.Text(), nullable=True))
    op.add_column("backtests", sa.Column("runs_gz", LargeBinary(), nullable=True))
    op.add_column("backtests", sa.Column("net_pnl_usd", Float(), nullable=True))
    op.add_column("backtests", sa.Column("trades_count", Integer(), nullable=False, server_default="0"))
    op.add_column("backtests", sa.Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()))
    op.create_index("ix_backtests_backtest_code", "backtests", ["backtest_code"], unique=True)
    op.create_index("ix_backtests_mode_hash", "backtests", ["mode", "params_hash"])
    op.create_index("ix_backtests_user_id", "backtests", ["user_id"])


def downgrade():
    op.drop_index("ix_backtests_user_id", table_name="backtests")
    op.drop_index("ix_backtests_mode_hash", table_name="backtests")
    op.drop_index("ix_backtests_backtest_code", table_name="backtests")
    for col in (
        "created_at",
        "trades_count",
        "net_pnl_usd",
        "runs_gz",
        "result_json",
        "params_json",
        "title",
        "user_id",
        "params_hash",
        "mode",
        "backtest_code",
    ):
        op.drop_column("backtests", col)
