"""Record the stop-loss and take-profit thresholds evaluated for each algo cycle."""
import sqlalchemy as sa

from alembic import op

revision = "027"
down_revision = "026"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("algo_trade_cycles", sa.Column("exit_thresholds", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("algo_trade_cycles", "exit_thresholds")
