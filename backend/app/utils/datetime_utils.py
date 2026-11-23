from datetime import UTC, datetime


def timestamp():
    return int(datetime.now(UTC).timestamp())
