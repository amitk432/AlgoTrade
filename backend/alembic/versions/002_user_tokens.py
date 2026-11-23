import sqlalchemy as sa

from alembic import op

revision = "002"
down_revision = "001"


def upgrade():
    op.add_column("users", sa.Column("token_digest", sa.String(), nullable=True))
    op.create_unique_constraint("uq_users_token_digest", "users", ["token_digest"])


def downgrade():
    op.drop_constraint("uq_users_token_digest", "users", type_="unique")
    op.drop_column("users", "token_digest")
