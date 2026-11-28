import sqlalchemy as sa

from alembic import op

revision = "007"
down_revision = "006"


def upgrade():
    op.add_column("users", sa.Column("default_stop_loss", sa.JSON(), nullable=True))
    op.add_column("users", sa.Column("default_take_profit", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("users", "default_take_profit")
    op.drop_column("users", "default_stop_loss")
