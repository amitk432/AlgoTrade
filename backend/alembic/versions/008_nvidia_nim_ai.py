import sqlalchemy as sa

from alembic import op

revision = "008"
down_revision = "007"


def upgrade():
    op.add_column("users", sa.Column("nvidia_nim_key_encrypted", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("nvidia_nim_key_hint", sa.String(length=64), nullable=True))
    op.add_column("users", sa.Column("nvidia_nim_model", sa.String(length=160), nullable=True))


def downgrade():
    op.drop_column("users", "nvidia_nim_model")
    op.drop_column("users", "nvidia_nim_key_hint")
    op.drop_column("users", "nvidia_nim_key_encrypted")
