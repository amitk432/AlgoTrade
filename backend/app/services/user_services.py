from hashlib import sha256

from app.repositories import user_repository


def digest(token):
    return sha256(token.encode()).hexdigest()


async def identify(session, token):
    return await user_repository.by_digest(session, digest(token))
