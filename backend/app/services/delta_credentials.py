from base64 import urlsafe_b64encode
from hashlib import sha256
from json import dumps, loads
from pathlib import Path
from tempfile import NamedTemporaryFile

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings


def credential_cipher():
    token = settings.api_token.get_secret_value().encode()
    return Fernet(urlsafe_b64encode(sha256(b"delta-credentials\x00" + token).digest()))


def vault_cipher():
    secret = (settings.auth_secret or settings.api_token).get_secret_value().encode()
    return Fernet(urlsafe_b64encode(sha256(b"user-vault\x00" + secret).digest()))


def encrypt_secret(value: str) -> str:
    return vault_cipher().encrypt(value.encode()).decode()


def decrypt_secret(payload: str | None) -> str | None:
    if not payload:
        return None
    return vault_cipher().decrypt(payload.encode()).decode()


def mask_key(key: str) -> str:
    if len(key) <= 8:
        return "*" * len(key)
    return f"{key[:4]}••••{key[-4:]}"


def encrypt_delta_pair(key: str, secret: str) -> tuple[str, str]:
    return encrypt_secret(dumps([key, secret])), mask_key(key)


def decrypt_delta_pair(payload: str | None) -> tuple[str, str] | None:
    raw = decrypt_secret(payload)
    if not raw:
        return None
    pair = loads(raw)
    return str(pair[0]), str(pair[1])


def env_delta_credentials() -> tuple[str, str] | None:
    if settings.delta_api_key and settings.delta_api_secret:
        k = settings.delta_api_key.get_secret_value().strip()
        s = settings.delta_api_secret.get_secret_value().strip()
        if k and s:
            return k, s
    return None


def load_credentials():
    try:
        payload = settings.delta_credentials_path.read_bytes()
        return tuple(loads(credential_cipher().decrypt(payload)))
    except FileNotFoundError:
        return env_delta_credentials()


def credential_status():
    try:
        return {"configured": load_credentials() is not None, "needs_reentry": False}
    except InvalidToken:
        env_creds = env_delta_credentials()
        if env_creds is not None:
            return {"configured": True, "needs_reentry": False}
        return {"configured": False, "needs_reentry": True}


def save_credentials(key, secret):
    path = settings.delta_credentials_path
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    payload = credential_cipher().encrypt(dumps([key, secret]).encode())
    with NamedTemporaryFile(dir=path.parent, delete=False) as output:
        staged = Path(output.name)
        try:
            output.write(payload)
            output.flush()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def remove_credentials():
    settings.delta_credentials_path.unlink(missing_ok=True)


def resolve_user_delta_credentials(user) -> tuple[str, str] | None:
    """Resolve personal Delta Exchange key for a user, or .env/operator fallback if authorized."""
    if user is not None:
        if user.delta_key_encrypted:
            try:
                return decrypt_delta_pair(user.delta_key_encrypted)
            except InvalidToken:
                return None
        from app.services.auth_service import user_has_valid_operator_token

        if user_has_valid_operator_token(user):
            try:
                return load_credentials()
            except InvalidToken:
                return env_delta_credentials()
        return None
    try:
        return load_credentials()
    except InvalidToken:
        return env_delta_credentials()
