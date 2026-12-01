import sqlalchemy as sa

from alembic import op

revision = "014"
down_revision = "013"


def upgrade():
    op.create_table(
        "trading_journal_entries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("owner_key", sa.String(length=64), nullable=False, index=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=True),
        sa.Column("trade_date", sa.String(length=16), nullable=False, index=True),
        sa.Column("symbol", sa.String(length=64), nullable=False, server_default="BTC-STRADDLE"),
        sa.Column("direction", sa.String(length=16), nullable=False, server_default="short"),
        sa.Column("strategy_tag", sa.String(length=64), nullable=False, server_default="atm_straddle"),
        sa.Column("mistake_tag", sa.String(length=64), nullable=False, server_default="none"),
        sa.Column("pnl_usd", sa.Float(), nullable=True),
        sa.Column("entry_rationale", sa.Text(), nullable=False, server_default=""),
        sa.Column("exit_rationale", sa.Text(), nullable=False, server_default=""),
        sa.Column("lessons_learned", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("trading_journal_entries")
