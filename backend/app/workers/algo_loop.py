"""Always-on algo scheduler: runs active algo strategies cleanly in one long-lived asyncio loop.

Replaces the 1s Celery Beat task so active strategies reuse one HTTP keep-alive client,
one SQLAlchemy async connection pool, and one shared ticker cache without prefork worker churn.
Run with `python -m app.workers.algo_loop`.
"""

import asyncio
import logging
import os
from pathlib import Path
from time import monotonic

from app.core.logging import configure_logging
from app.integrations.delta_exchange.client import (
    close_shared_http_client,
    use_shared_http_client,
)
from app.integrations.delta_exchange.ws_feed import (
    enable_ws_market_feed,
    market_feed,
    stop_ws_market_feed,
)
from app.services.algo_engine import run_active_algos_tick
from app.services.email_notifications import flush_pending_emails
from app.workers.shutdown import stop_on_sigterm

logger = logging.getLogger(__name__)

HEARTBEAT_PATH = Path("/tmp/algo-loop-heartbeat")
TICK_TIMEOUT_SECONDS = max(10.0, float(os.getenv("ALGO_LOOP_TIMEOUT_SEC", "20")))
EMAIL_FLUSH_TIMEOUT_SECONDS = 15.0


def loop_interval_seconds(requested_ms: int | None = None) -> float:
    """Return configured tick interval in seconds (default 500ms floor; tunable on HP via ALGO_LOOP_MIN_INTERVAL_MS)."""
    raw = requested_ms if requested_ms is not None else int(os.getenv("ALGO_LOOP_INTERVAL_MS", "1000"))
    min_sec = max(0.15, int(os.getenv("ALGO_LOOP_MIN_INTERVAL_MS", "500")) / 1000.0)
    return max(min_sec, raw / 1000.0)


async def _drain_emails() -> None:
    try:
        await asyncio.wait_for(flush_pending_emails(), timeout=EMAIL_FLUSH_TIMEOUT_SECONDS)
    except Exception:
        logger.warning("Pending email flush failed in algo loop", exc_info=True)


async def run_once(*, drain_emails: bool = True) -> int:
    """One-shot runs drain emails before their loop exits. Persistent runs leave them scheduled."""
    ran = await asyncio.wait_for(run_active_algos_tick(wait_all=drain_emails), timeout=TICK_TIMEOUT_SECONDS)
    if drain_emails:
        await _drain_emails()
    return ran


async def run_forever() -> None:
    """Run non-overlapping algo ticks in a single persistent event loop."""
    from app.db.database import engine

    use_shared_http_client()
    enable_ws_market_feed()
    interval = loop_interval_seconds()
    stop = stop_on_sigterm()
    min_pace = max(0.15, min(0.25, interval))
    logger.warning("Algo execution loop started: every %.0fms (timeout %.1fs)", interval * 1000, TICK_TIMEOUT_SECONDS)
    try:
        while not stop.is_set():
            started = monotonic()
            ran = 0
            try:
                ran = await run_once(drain_emails=False)
            except TimeoutError:
                logger.warning("Algo loop tick timed out after %.1fs; skipping round", TICK_TIMEOUT_SECONDS)
            except Exception:
                logger.warning("Algo loop tick failed", exc_info=True)
            HEARTBEAT_PATH.touch()
            elapsed = monotonic() - started
            remaining = max(0.0, interval - elapsed)
            if ran > 0 and market_feed().enabled:
                # Wake up right when a subscribed WebSocket quote/book changes, respecting min_pace.
                if elapsed < min_pace:
                    await asyncio.sleep(min_pace - elapsed)
                await market_feed().wait_for_update(max(0.05, interval - (monotonic() - started)))
            else:
                await asyncio.sleep(max(0.2, remaining))
    finally:
        await stop_ws_market_feed()
        await _drain_emails()
        await close_shared_http_client()
        await engine.dispose()


if __name__ == "__main__":
    configure_logging()
    asyncio.run(run_forever())
