"""Store replay details separately so opening a summary never reads all bars."""
import sqlalchemy as sa

from alembic import op

revision = "025"
down_revision = "024"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "backtest_timelines",
        sa.Column("backtest_id", sa.Integer, sa.ForeignKey("backtests.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("bars_gz", sa.LargeBinary, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("backtest_timelines")
