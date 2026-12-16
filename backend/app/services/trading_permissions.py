"""App-side permission for using a Delta API key to change exchange state.

Modes (stored per user in users.trading_mode; operator uses OPERATOR_TRADING_MODE):
- read_only:  no order placement, edit, cancel or leverage change. App-managed protective exits CANNOT run.
- close_only: default. Only reduce-only orders (protective/manual exits) and cancelling non-protective
              pending orders. Nothing that can open or increase exposure.
- live:       everything, still subject to route/algo risk checks.

This governs what THIS app does with the key; it does not change the key's permissions on Delta.
Every DeltaClient mutation re-reads the mode right before calling the exchange (no cache), and a client
built without a permission check refuses all mutations (fail closed).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from fastapi import HTTPException

READ_ONLY = "read_only"
CLOSE_ONLY = "close_only"
LIVE = "live"
MODES = (READ_ONLY, CLOSE_ONLY, LIVE)
LIVE_CONFIRMATION = "ENABLE LIVE TRADING"

PermissionLoader = Callable[[], Awaitable[str]]


class TradingBlocked(HTTPException):
    def __init__(self, mode: str, action: str):
        label = {READ_ONLY: "READ ONLY", CLOSE_ONLY: "CLOSE ONLY (live trading off)"}.get(mode, mode)
        super().__init__(403, f"Blocked: {action} is not allowed while trading mode is {label}.")
        self.mode = mode
        self.action = action


def allowed(mode: str, action: str, *, reduce_only: bool = False, protective: bool = False) -> bool:
    """Single decision table for every exchange mutation.

    action: place_order | edit_order | cancel_order | set_leverage | set_margin_mode
    reduce_only: the order can only shrink an existing position (Delta enforces this flag).
    protective: for cancel_order, the target order is a reduce-only/stop order guarding a position.
    """
    if mode == LIVE:
        return True
    if mode == CLOSE_ONLY:
        if action == "place_order":
            return reduce_only
        if action == "cancel_order":
            return not protective  # pending entries may be cancelled; protective orders are preserved
        return False  # edits could raise size; leverage and margin-mode changes only precede entries
    return False  # read_only and unknown modes


def normalize_mode(raw: str | None) -> str:
    return raw if raw in MODES else CLOSE_ONLY


def permission_for(account) -> PermissionLoader:
    """Loader that reads the CURRENT mode from the database on every call (stale-cache safe)."""
    if account is None:
        from app.core.config import settings

        async def operator_mode() -> str:
            return normalize_mode(settings.operator_trading_mode)

        return operator_mode

    user_id = account.id

    async def user_mode() -> str:
        from sqlalchemy import select

        from app.db.database import sessions
        from app.models.user_models import User

        async with sessions() as db:
            return normalize_mode(await db.scalar(select(User.trading_mode).where(User.id == user_id)))

    return user_mode
