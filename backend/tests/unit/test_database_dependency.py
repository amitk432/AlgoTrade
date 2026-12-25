import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.db import dependencies
from app.db.dependencies import Database


def test_changes_are_committed_before_the_reply_is_sent(monkeypatch):
    """Otherwise a new sign-in token can be refused, and a failed save still looks like a success."""
    events = []

    class Sessions:
        @asynccontextmanager
        async def begin(self):
            yield object()
            events.append("commit")

    monkeypatch.setattr(dependencies, "sessions", Sessions())
    app = FastAPI()

    @app.post("/x")
    async def handler(db: Database):
        return {}

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        events.append(message["type"])

    scope = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST", "path": "/x",
             "raw_path": b"/x", "query_string": b"", "headers": [], "scheme": "http", "server": ("t", 80), "client": ("t", 1)}
    asyncio.run(app(scope, receive, send))
    assert events[:2] == ["commit", "http.response.start"]
