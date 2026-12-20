"""Store call and put strike selection independently."""
import sqlalchemy as sa

from alembic import op

revision = "034"
down_revision = "033"
branch_labels = None
depends_on = None


def upgrade():
    for column in ("call_moneyness", "put_moneyness"):
        op.add_column("algo_strategies", sa.Column(column, sa.String(8), nullable=False, server_default="atm"))


def downgrade():
    for column in ("put_moneyness", "call_moneyness"):
        op.drop_column("algo_strategies", column)
