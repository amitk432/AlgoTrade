import sqlalchemy as sa

from alembic import op

revision = "013"
down_revision = "012"


def upgrade():
    op.add_column(
        "algo_strategies",
        sa.Column("combined_sl_unit", sa.String(length=16), nullable=False, server_default="usd"),
    )
    op.add_column(
        "algo_strategies",
        sa.Column("combined_tp_unit", sa.String(length=16), nullable=False, server_default="usd"),
    )


def downgrade():
    op.drop_column("algo_strategies", "combined_tp_unit")
    op.drop_column("algo_strategies", "combined_sl_unit")
