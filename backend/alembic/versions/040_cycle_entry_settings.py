"""Save each trade's algo settings at entry (entry_settings). Additive.

Past trades are filled in only where the settings are certain: the algo was last edited before the trade opened.
Migration 029 set edited_at = created_at on older algos without knowing their edits, so those rows are left empty.
"""
import sqlalchemy as sa

from alembic import op

revision = "040"
down_revision = "039"
branch_labels = None
depends_on = None

SETTINGS = (
    "entry_time_ist", "exit_time_ist",
    "combined_stop_loss_usd", "combined_sl_unit", "combined_take_profit_usd", "combined_tp_unit",
    "trailing_sl_enabled", "trailing_sl_activate_usd", "trailing_activate_unit",
    "trailing_sl_offset_usd", "trailing_offset_unit", "disable_tp_on_trailing",
    "breakeven_enabled", "move_sl_to_breakeven_usd", "breakeven_unit", "breakeven_buffer_usd",
)


def upgrade() -> None:
    op.add_column("algo_trade_cycles", sa.Column("entry_settings", sa.JSON(), nullable=True))
    pairs = ", ".join(f"'{name}', a.{name}" for name in SETTINGS)
    op.execute(
        f"UPDATE algo_trade_cycles c SET entry_settings = json_build_object({pairs}) FROM algo_strategies a "
        "WHERE a.id = c.algo_id AND a.strategy_type <> 'delta_neutral' "
        "AND a.edited_at <> a.created_at AND a.edited_at < c.entry_time_utc"
    )


def downgrade() -> None:
    op.drop_column("algo_trade_cycles", "entry_settings")
