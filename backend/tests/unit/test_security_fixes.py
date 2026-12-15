import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from app.repositories import backtest_repository
from app.routes import auth_route


def test_oauth_link_to_unverified_account_evicts_the_presquatter():
    squatted = SimpleNamespace(id=7, email_verified=False, password_hash="attacker-chosen")
    with patch.object(auth_route.user_repository, "by_email", AsyncMock(return_value=squatted)), patch.object(
        auth_route.user_repository, "revoke_all_sessions", AsyncMock()
    ) as revoke:
        user = asyncio.run(auth_route._link_by_email(object(), "victim@x.com", provider_verified=True))
    assert user is squatted and squatted.password_hash is None
    revoke.assert_awaited_once()


def test_oauth_link_keeps_verified_account_password_and_refuses_unverified_provider_email():
    owner = SimpleNamespace(id=8, email_verified=True, password_hash="owner")
    with patch.object(auth_route.user_repository, "by_email", AsyncMock(return_value=owner)), patch.object(
        auth_route.user_repository, "revoke_all_sessions", AsyncMock()
    ) as revoke:
        assert asyncio.run(auth_route._link_by_email(object(), "o@x.com", provider_verified=True)).password_hash == "owner"
        revoke.assert_not_awaited()
        with pytest.raises(HTTPException) as err:
            asyncio.run(auth_route._link_by_email(object(), "o@x.com", provider_verified=False))
        assert err.value.status_code == 403


def test_saved_backtests_are_owner_scoped():
    user_sql = str(backtest_repository.owner_clause(SimpleNamespace(id=5)).compile(compile_kwargs={"literal_binds": True}))
    op_sql = str(backtest_repository.owner_clause(None).compile())
    assert "user_id = 5" in user_sql
    assert "user_id IS NULL" in op_sql


def test_saved_backtests_are_shared_but_delete_is_owner_only():
    class Capture:
        sql = ""

        async def scalars(self, stmt):
            Capture.sql = str(stmt)
            return SimpleNamespace(all=list)

        async def scalar(self, stmt):
            Capture.sql = str(stmt)

    asyncio.run(backtest_repository.list_saved(Capture()))
    assert "user_id" not in Capture.sql.split("WHERE")[1]
    asyncio.run(backtest_repository.shared_by_code(Capture(), "BT-X"))
    assert "user_id" not in Capture.sql.split("WHERE")[1]
    asyncio.run(backtest_repository.owned_by_code(Capture(), "BT-X", SimpleNamespace(id=5)))
    assert "user_id" in Capture.sql.split("WHERE")[1]
    row = SimpleNamespace(user_id=5)
    assert backtest_repository.is_owner(row, SimpleNamespace(id=5))
    assert not backtest_repository.is_owner(row, SimpleNamespace(id=6))
    assert not backtest_repository.is_owner(row, None)
