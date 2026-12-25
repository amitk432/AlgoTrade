import asyncio
import signal


def stop_on_sigterm() -> asyncio.Event:
    """Docker stops containers with SIGTERM, which Python ignores as PID 1. Loops check this between ticks."""
    stop = asyncio.Event()
    asyncio.get_running_loop().add_signal_handler(signal.SIGTERM, stop.set)
    return stop
