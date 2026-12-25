import json
import logging
import re
from contextvars import ContextVar
from datetime import UTC, datetime

from app.core.config import settings

# Set per HTTP request by app.core.observability; {} in workers.
request_context: ContextVar[dict] = ContextVar("request_context", default={})  # noqa: B039 - never mutated

_SECRETS = (
    (re.compile(r"(?i)\b(bearer|basic)\s+[\w.~+/=-]{8,}"), r"\1 [redacted]"),
    (re.compile(r"\b(usr_|nvapi-|xsmtpsib-|GOCSPX-)[\w-]{8,}"), r"\1[redacted]"),
    (re.compile(r"(://[^:/\s@]+:)[^@\s]+@"), r"\1[redacted]@"),
    (
        re.compile(r"(?i)([\"']?\b\w*(?:password|secret|api[_-]?key|access_token|otp|code_verifier)[\"']?\s*[=:]\s*)[\"']?[^\s,;&\"'}]+"),
        r"\1[redacted]",
    ),
)


def redact(text: str) -> str:
    for pattern, replacement in _SECRETS:
        text = pattern.sub(replacement, text)
    return text


class StructuredFormatter(logging.Formatter):
    def format(self, record):
        entry = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "service": settings.app_mode,
            "message": redact(record.getMessage()),
            **request_context.get(),
            **getattr(record, "fields", {}),
        }
        if record.exc_info:
            entry["exception"] = redact(self.formatException(record.exc_info))
        return json.dumps(entry, default=str)


def configure_logging():
    handler = logging.StreamHandler()
    handler.setFormatter(StructuredFormatter())
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)
    for name in ("uvicorn", "uvicorn.error"):
        server = logging.getLogger(name)
        server.handlers.clear()
        server.propagate = True
    # Replaced by one line per request with the request ID and duration.
    logging.getLogger("uvicorn.access").disabled = True
