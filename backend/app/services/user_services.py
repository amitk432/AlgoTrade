from app.repositories import user_repository


async def history(session):
    return await user_repository.recent(session)


from hashlib import sha256
from secrets import token_urlsafe

from app.schemas.user_schemas import UserCreated


def digest(token):
    return sha256(token.encode()).hexdigest()


async def create(session, name):
    token = token_urlsafe(32)
    user = await user_repository.save(session, name=name, token_digest=digest(token))
    return UserCreated(id=user.id, name=user.name, access_token=token)


async def identify(session, token):
    return await user_repository.by_digest(session, digest(token))
