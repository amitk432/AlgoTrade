import sqlalchemy as sa

from alembic import op

revision = "003"
down_revision = "002"


def upgrade():
    op.add_column("users", sa.Column("email", sa.String(320), nullable=True))
    op.add_column("users", sa.Column("email_verified", sa.Boolean(), server_default=sa.false(), nullable=False))
    op.add_column("users", sa.Column("password_hash", sa.String(512), nullable=True))
    op.add_column("users", sa.Column("google_sub", sa.String(255), nullable=True))
    op.add_column("users", sa.Column("supabase_uid", sa.String(255), nullable=True))
    op.add_column("users", sa.Column("avatar_url", sa.String(1024), nullable=True))
    op.add_column("users", sa.Column("phone", sa.String(32), nullable=True))
    op.add_column("users", sa.Column("timezone", sa.String(64), server_default="Asia/Kolkata", nullable=False))
    op.add_column("users", sa.Column("preferred_currency", sa.String(8), server_default="USD", nullable=False))
    op.add_column("users", sa.Column("default_lot_size", sa.Integer(), server_default="100", nullable=False))
    op.add_column("users", sa.Column("default_capital_usd", sa.String(32), server_default="100", nullable=False))
    op.add_column("users", sa.Column("default_stop_loss_usd", sa.String(32), server_default="30", nullable=False))
    op.add_column("users", sa.Column("default_take_profit_usd", sa.String(32), server_default="30", nullable=False))
    op.add_column("users", sa.Column("delta_key_encrypted", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("delta_key_hint", sa.String(64), nullable=True))
    op.add_column("users", sa.Column("operator_token_encrypted", sa.Text(), nullable=True))
    op.add_column("users", sa.Column("role", sa.String(32), server_default="user", nullable=False))
    op.add_column("users", sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.add_column("users", sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False))
    op.create_unique_constraint("uq_users_email", "users", ["email"])
    op.create_unique_constraint("uq_users_google_sub", "users", ["google_sub"])
    op.create_unique_constraint("uq_users_supabase_uid", "users", ["supabase_uid"])

    op.create_table(
        "user_sessions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("token_digest", sa.String(128), nullable=False),
        sa.Column("label", sa.String(128), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("token_digest", name="uq_user_sessions_token_digest"),
    )
    op.create_index("ix_user_sessions_user_id", "user_sessions", ["user_id"])

    op.create_table(
        "email_otps",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("email", sa.String(320), nullable=False),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("code_digest", sa.String(128), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_email_otps_email", "email_otps", ["email"])


def downgrade():
    op.drop_index("ix_email_otps_email", table_name="email_otps")
    op.drop_table("email_otps")
    op.drop_index("ix_user_sessions_user_id", table_name="user_sessions")
    op.drop_table("user_sessions")
    op.drop_constraint("uq_users_supabase_uid", "users", type_="unique")
    op.drop_constraint("uq_users_google_sub", "users", type_="unique")
    op.drop_constraint("uq_users_email", "users", type_="unique")
    for column in (
        "updated_at",
        "created_at",
        "role",
        "operator_token_encrypted",
        "delta_key_hint",
        "delta_key_encrypted",
        "default_take_profit_usd",
        "default_stop_loss_usd",
        "default_capital_usd",
        "default_lot_size",
        "preferred_currency",
        "timezone",
        "phone",
        "avatar_url",
        "supabase_uid",
        "google_sub",
        "password_hash",
        "email_verified",
        "email",
    ):
        op.drop_column("users", column)
