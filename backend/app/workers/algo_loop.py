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

from app.integrations.delta_exchange.client import (
    close_shared_http_client,
    use_shared_http_client,
)
from app.services.algo_engine import run_active_algos_tick
from app.services.email_notifications import flush_pending_emails

logger = logging.getLogger(__name__)

HEARTBEAT_PATH = Path("/tmp/algo-loop-heartbeat")
TICK_TIMEOUT_SECONDS = max(10.0, float(os.getenv("ALGO_LOOP_TIMEOUT_SEC", "20")))
EMAIL_FLUSH_TIMEOUT_SECONDS = 15.0


def loop_interval_seconds(requested_ms: int | None = None) -> float:
    """Return configured tick interval in seconds, floored at 500ms."""
    raw = requested_ms if requested_ms is not None else int(os.getenv("ALGO_LOOP_INTERVAL_MS", "1000"))
    return max(0.5, raw / 1000.0)


async def _drain_emails() -> None:
    try:
        await asyncio.wait_for(flush_pending_emails(), timeout=EMAIL_FLUSH_TIMEOUT_SECONDS)
    except Exception:
        logger.warning("Pending email flush failed in algo loop", exc_info=True)


async def run_once(*, drain_emails: bool = True) -> int:
    """One-shot runs drain emails before their loop exits. Persistent runs leave them scheduled."""
    ran = await asyncio.wait_for(run_active_algos_tick(), timeout=TICK_TIMEOUT_SECONDS)
    if drain_emails:
        await _drain_emails()
    return ran


async def run_forever() -> None:
    """Run non-overlapping algo ticks in a single persistent event loop."""
    from app.db.database import engine

    use_shared_http_client()
    interval = loop_interval_seconds()
    logger.warning("Algo execution loop started: every %.0fms (timeout %.1fs)", interval * 1000, TICK_TIMEOUT_SECONDS)
    try:
        while True:
            started = monotonic()
            try:
                await run_once(drain_emails=False)
            except TimeoutError:
                logger.warning("Algo loop tick timed out after %.1fs; skipping round", TICK_TIMEOUT_SECONDS)
            except Exception:
                logger.warning("Algo loop tick failed", exc_info=True)
            HEARTBEAT_PATH.touch()
            elapsed = monotonic() - started
            await asyncio.sleep(max(0.2, interval - elapsed))
    finally:
        await _drain_emails()
        await close_shared_http_client()
        await engine.dispose()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    asyncio.run(run_forever())
