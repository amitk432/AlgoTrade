"""Link the last known protection reason to the orders it closed. Data only, additive.

Until now only the newest reason per user was kept, with no order ids. Orders the app sent within 15 seconds of that
trigger are matched to it; older reasons were overwritten and cannot be recovered.
"""
from alembic import op

revision = "041"
down_revision = "040"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "INSERT INTO audit_events (user_id, owner_key, kind, detail, created_at) "
        "SELECT u.id, r.owner_key, 'position_exit', "
        "json_build_object('order_ids', json_agg(r.delta_order_id), 'reason', u.balance_protection_last_reason)::text, "
        "u.balance_protection_last_triggered_at "
        "FROM users u JOIN delta_trade_records r ON r.user_id = u.id AND r.source = 'api' AND r.gross_pnl_usd <> 0 "
        "AND r.trade_time_utc BETWEEN u.balance_protection_last_triggered_at - interval '15 seconds' "
        "AND u.balance_protection_last_triggered_at + interval '15 seconds' "
        "WHERE u.balance_protection_last_reason IS NOT NULL "
        "GROUP BY u.id, r.owner_key, u.balance_protection_last_reason, u.balance_protection_last_triggered_at"
    )


def downgrade() -> None:
    op.execute("DELETE FROM audit_events WHERE kind = 'position_exit'")
