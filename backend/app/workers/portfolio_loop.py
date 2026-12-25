"""Single-instance minute scheduler for the micro VM, replacing embedded Beat."""
import asyncio
import logging
from contextlib import suppress
from pathlib import Path
from time import monotonic

from app.core.logging import configure_logging
from app.db.database import engine
from app.integrations.delta_exchange.client import (
    close_shared_http_client,
    use_shared_http_client,
)
from app.workers.portfolio_tasks import (
    _run_scheduled_account_digests,
    _track_all_accounts,
    _with_email_flush,
)
from app.workers.shutdown import stop_on_sigterm

logger = logging.getLogger(__name__)


async def periodic(job, timeout: int, stop: asyncio.Event):
    # Separate clocks so a slow digest can't delay the next portfolio snapshot.
    heartbeat = Path(f"/tmp/{job.__name__}-heartbeat")
    while not stop.is_set():
        started = monotonic()
        try:
            await asyncio.wait_for(job(), timeout)
        except Exception:
            logger.exception("Scheduled job %s failed", job.__name__)
        else:
            heartbeat.touch()
        with suppress(TimeoutError):
            await asyncio.wait_for(stop.wait(), max(1, 60 - (monotonic() - started)))


async def digests():
    await _with_email_flush(_run_scheduled_account_digests())


async def main():
    use_shared_http_client()
    stop = stop_on_sigterm()
    try:
        await asyncio.gather(periodic(_track_all_accounts, 50, stop), periodic(digests, 150, stop))
    finally:
        await close_shared_http_client()
        await engine.dispose()


if __name__ == "__main__":
    configure_logging()
    asyncio.run(main())
