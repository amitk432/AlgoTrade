"""Targets for workloads that can write data or consume substantial resources."""
from urllib.parse import urlsplit


def isolated_origin(value: str) -> str:
    url = urlsplit(value)
    if (
        url.scheme != "http"
        or url.hostname not in {"127.0.0.1", "::1"}
        or url.port not in {8010, 4173}
        or url.username is not None
        or url.password is not None
        or url.path not in {"", "/"}
        or url.query
        or url.fragment
    ):
        raise ValueError("Use the isolated QA loopback service on port 8010 or 4173")
    return value.rstrip("/")
