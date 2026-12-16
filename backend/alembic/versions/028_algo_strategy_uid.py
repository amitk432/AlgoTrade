"""Give every algo strategy a backend-only UUID (strategy_uid); existing rows are backfilled."""
from uuid import uuid4

import sqlalchemy as sa

from alembic import op

revision = "028"
down_revision = "027"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("algo_strategies", sa.Column("strategy_uid", sa.String(36), nullable=True))
    conn = op.get_bind()
    for (algo_id,) in conn.execute(sa.text("SELECT id FROM algo_strategies WHERE strategy_uid IS NULL")).fetchall():
        conn.execute(
            sa.text("UPDATE algo_strategies SET strategy_uid = :uid WHERE id = :id"), {"uid": str(uuid4()), "id": algo_id}
        )
    op.alter_column("algo_strategies", "strategy_uid", nullable=False)
    op.create_index("ux_algo_strategies_strategy_uid", "algo_strategies", ["strategy_uid"], unique=True)


def downgrade() -> None:
    op.drop_index("ux_algo_strategies_strategy_uid", table_name="algo_strategies")
    op.drop_column("algo_strategies", "strategy_uid")
