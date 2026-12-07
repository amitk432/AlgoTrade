"""OTP guesses must stay counted even though the request transaction rolls back on the 400. Needs Postgres (CI)."""

import os
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi import HTTPException

from app.db.database import sessions
from app.models.user_models import EmailOtp
from app.services.auth_service import MAX_OTP_ATTEMPTS, consume_otp, digest

pytestmark = pytest.mark.skipif(not os.environ.get("CI"), reason="needs Postgres (runs in CI)")


async def _guess(email: str, code: str) -> int:
    try:
        async with sessions.begin() as db:  # same shape as the request-scoped dependency
            await consume_otp(db, email, "password_reset", code)
        return 200
    except HTTPException as err:
        return err.status_code


async def test_wrong_guesses_persist_and_lock_out_even_the_right_code():
    email = f"victim-{uuid4().hex[:8]}@example.com"
    async with sessions.begin() as db:
        db.add(
            EmailOtp(
                email=email,
                purpose="password_reset",
                code_digest=digest(f"{email}:password_reset:123456"),
                expires_at=datetime.now(UTC) + timedelta(minutes=10),
            )
        )
    assert [await _guess(email, "000000") for _ in range(MAX_OTP_ATTEMPTS)] == [400] * MAX_OTP_ATTEMPTS
    assert await _guess(email, "123456") == 429  # brute force exhausted: correct code no longer accepted
