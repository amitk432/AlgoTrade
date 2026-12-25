"""Request IDs, latency histograms and readiness for the HTTP apps.

/metrics (Prometheus text) is reachable only inside the Docker network, because nginx proxies /api and not /metrics.
/api/metrics gives the workspace operator the same data as percentiles.
"""

import asyncio
import logging
import re
from bisect import bisect_left
from contextvars import ContextVar
from time import monotonic, perf_counter
from uuid import uuid4

from fastapi import Depends, FastAPI
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy import event, text

from app.core.logging import request_context
from app.core.security import authorize
from app.db.database import engine

logger = logging.getLogger("app.request")

BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0)
QUIET_PATHS = {"/health", "/api/health", "/api/ready", "/metrics"}
READY_TIMEOUT_SECONDS = 3.0
_REQUEST_ID = re.compile(r"[\w-]{8,64}")
_TRACEPARENT = re.compile(r"[\da-f]{2}-([\da-f]{32})-[\da-f]{16}-[\da-f]{2}")


class Histogram:
    def __init__(self):
        self.counts = [0] * (len(BUCKETS) + 1)
        self.total = 0.0

    def observe(self, seconds: float) -> None:
        self.counts[bisect_left(BUCKETS, seconds)] += 1
        self.total += seconds

    @property
    def count(self) -> int:
        return sum(self.counts)

    def quantile_ms(self, q: float) -> float | None:
        """Upper-bucket interpolation, like Prometheus histogram_quantile."""
        rank, seen = q * self.count, 0
        for i, n in enumerate(self.counts):
            if n and seen + n >= rank:
                if i == len(BUCKETS):
                    return BUCKETS[-1] * 1000
                low = BUCKETS[i - 1] if i else 0.0
                return round((low + (BUCKETS[i] - low) * (rank - seen) / n) * 1000, 1)
            seen += n
        return None


http_latency: dict[tuple[str, str, str], Histogram] = {}
db_latency = Histogram()
_started = monotonic()
_active = 0
_db_usage: ContextVar[dict | None] = ContextVar("db_usage", default=None)


@event.listens_for(engine.sync_engine, "before_cursor_execute")
def _query_started(conn, _cursor, _statement, _parameters, _context, _many):
    conn.info["query_started"] = perf_counter()


@event.listens_for(engine.sync_engine, "after_cursor_execute")
def _query_finished(conn, _cursor, _statement, _parameters, _context, _many):
    seconds = perf_counter() - conn.info.pop("query_started", perf_counter())
    db_latency.observe(seconds)
    usage = _db_usage.get()
    if usage is not None:
        usage["queries"] += 1
        usage["seconds"] += seconds


class ObservabilityMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        global _active
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = {k: v.decode("latin-1") for k, v in scope["headers"] if k in (b"x-request-id", b"traceparent")}
        given = headers.get(b"x-request-id", "")
        ids = {"request_id": given if _REQUEST_ID.fullmatch(given) else uuid4().hex}
        if trace := _TRACEPARENT.fullmatch(headers.get(b"traceparent", "")):
            ids["trace_id"] = trace[1]
        context = request_context.set(ids)
        usage = {"queries": 0, "seconds": 0.0}
        db_context = _db_usage.set(usage)
        status = 0

        async def send_with_id(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message = {**message, "headers": [*message["headers"], (b"x-request-id", ids["request_id"].encode())]}
            await send(message)

        started = perf_counter()
        _active += 1
        try:
            await self.app(scope, receive, send_with_id)
        except Exception:
            logger.exception("Unhandled error in %s %s", scope["method"], scope["path"])
            if status:
                raise  # the response has begun, so the connection has to be dropped
            await JSONResponse(
                {"detail": "Something went wrong on the server.", "request_id": ids["request_id"]}, 500
            )(scope, receive, send_with_id)
        finally:
            _active -= 1
            seconds = perf_counter() - started
            # Templates such as /api/algos/{algo_id} keep the number of series bounded.
            route = getattr(scope.get("route"), "path", None) or "unmatched"
            if route != "unmatched" and scope["path"].startswith("/api/") and not route.startswith("/api/"):
                route = f"/api{route}"  # newer FastAPI reports the path inside the included router
            key = (scope["method"], route, f"{status // 100}xx")
            http_latency.setdefault(key, Histogram()).observe(seconds)
            if scope["path"] not in QUIET_PATHS:
                logger.info("%s %s %s", scope["method"], route, status, extra={"fields": {
                    "method": scope["method"], "route": route, "status": status, "duration_ms": round(seconds * 1000, 1),
                    "db_queries": usage["queries"], "db_ms": round(usage["seconds"] * 1000, 1)}})
            _db_usage.reset(db_context)
            request_context.reset(context)


def _series(name: str, labels: str, hist: Histogram) -> list[str]:
    lines, running, sep = [], 0, "," if labels else ""
    for bound, n in zip((*BUCKETS, "+Inf"), hist.counts, strict=True):
        running += n
        lines.append(f'{name}_bucket{{{labels}{sep}le="{bound}"}} {running}')
    braces = f"{{{labels}}}" if labels else ""
    return [*lines, f"{name}_sum{braces} {hist.total:.6f}", f"{name}_count{braces} {running}"]


def prometheus_text() -> str:
    lines = ["# TYPE http_request_duration_seconds histogram"]
    for (method, route, status), hist in sorted(http_latency.items()):
        lines += _series("http_request_duration_seconds", f'method="{method}",route="{route}",status="{status}"', hist)
    lines += ["# TYPE db_query_duration_seconds histogram", *_series("db_query_duration_seconds", "", db_latency)]
    lines += ["# TYPE http_requests_active gauge", f"http_requests_active {_active}"]
    lines += ["# TYPE process_uptime_seconds gauge", f"process_uptime_seconds {monotonic() - _started:.0f}"]
    return "\n".join(lines) + "\n"


def percentiles() -> dict:
    def row(hist: Histogram) -> dict:
        return {"count": hist.count, "p50_ms": hist.quantile_ms(0.5), "p95_ms": hist.quantile_ms(0.95), "p99_ms": hist.quantile_ms(0.99)}

    return {
        "uptime_seconds": round(monotonic() - _started),
        "routes": [{"method": m, "route": r, "status": s, **row(h)} for (m, r, s), h in sorted(http_latency.items())],
        "database": row(db_latency),
    }


async def _ready():
    async def ping():
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))

    try:
        await asyncio.wait_for(ping(), READY_TIMEOUT_SECONDS)
    except Exception as exc:  # noqa: BLE001 - any failure means not ready
        logger.warning("Readiness check failed: %s", type(exc).__name__)
        return JSONResponse({"status": "unavailable", "database": "down"}, 503)
    return {"status": "ready", "database": "ok"}


def install(app: FastAPI) -> None:
    app.add_middleware(ObservabilityMiddleware)
    app.add_api_route("/api/ready", _ready, include_in_schema=False)
    app.add_api_route("/metrics", prometheus_text, response_class=PlainTextResponse, include_in_schema=False)
    app.add_api_route("/api/metrics", percentiles, dependencies=[Depends(authorize)], include_in_schema=False)
