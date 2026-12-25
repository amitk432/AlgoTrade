"""Give every executed trade a backend-only UUID (trade_uid); existing rows are backfilled.

Additive: the server default keeps the previously deployed code able to insert rows.
"""
import sqlalchemy as sa

from alembic import op

revision = "038"
down_revision = "037"
branch_labels = None
depends_on = None

TABLES = ("algo_trade_cycles", "delta_trade_records")


def upgrade() -> None:
    for table in TABLES:
        # A volatile default is evaluated per row, so this also backfills existing trades with distinct UUIDs.
        op.add_column(
            table,
            sa.Column("trade_uid", sa.String(36), nullable=False, server_default=sa.text("gen_random_uuid()::text")),
        )
        op.create_index(f"ux_{table}_trade_uid", table, ["trade_uid"], unique=True)
    op.add_column("algo_execution_logs", sa.Column("trade_uid", sa.String(36), nullable=True))
    op.create_index("ix_algo_execution_logs_trade_uid", "algo_execution_logs", ["trade_uid"])


def downgrade() -> None:
    op.drop_index("ix_algo_execution_logs_trade_uid", table_name="algo_execution_logs")
    op.drop_column("algo_execution_logs", "trade_uid")
    for table in TABLES:
        op.drop_index(f"ux_{table}_trade_uid", table_name=table)
        op.drop_column(table, "trade_uid")
