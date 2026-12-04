"""Overlapping worker ticks must not evaluate the same algo/account twice. Needs the real Postgres CI provides."""

import os

import pytest

from app.db.database import LOCK_ALGO, sessions, try_xact_lock

pytestmark = pytest.mark.skipif(not os.environ.get("CI"), reason="needs Postgres (runs in CI)")


async def test_overlapping_tick_skips_locked_algo_until_commit():
    async with sessions.begin() as first:
        assert await try_xact_lock(first, LOCK_ALGO, 4242)
        async with sessions.begin() as overlapping:
            assert not await try_xact_lock(overlapping, LOCK_ALGO, 4242)
            assert await try_xact_lock(overlapping, LOCK_ALGO, 4243)  # other algos unaffected
    async with sessions.begin() as next_tick:
        assert await try_xact_lock(next_tick, LOCK_ALGO, 4242)  # released on commit
