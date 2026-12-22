"""Bounded historical jobs shared across API workers via Redis."""
import asyncio
import json
import logging
from uuid import uuid4

from fastapi import HTTPException
from redis import Redis
from redis.exceptions import RedisError

from app.core.config import settings
from app.delta_neutral.history import historical_range

logger = logging.getLogger(__name__)
_jobs = {}
_JOB_TTL_SECONDS = 3600


def _key(job_id: str) -> str:
    return f"dn:job:{job_id}"


def _redis():
    return Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=1,
        socket_timeout=2,
    )


def _public(job: dict) -> dict:
    return {k: v for k, v in job.items() if k not in ("owner", "task")}


def _persist(job: dict) -> None:
    try:
        with _redis() as r:
            r.setex(_key(job["job_id"]), _JOB_TTL_SECONDS, json.dumps(
                {k: v for k, v in job.items() if k != "task"},
                default=str,
            ))
    except RedisError:
        logger.debug("Redis unavailable while persisting Delta Neutral job %s", job["job_id"])


def _load(job_id: str) -> dict | None:
    try:
        with _redis() as r:
            raw = r.get(_key(job_id))
            return json.loads(raw) if raw else None
    except (RedisError, ValueError):
        return None


def _is_cancelled(job: dict) -> bool:
    if job["status"] == "cancelled":
        return True
    stored = _load(job["job_id"])
    return bool(stored and stored.get("status") == "cancelled")


def start(owner, payload):
    for job in _jobs.values():
        if job["owner"] == owner and job["status"] == "running":
            raise HTTPException(409, "A historical replay is already running for this account.")
    if sum(job["status"] == "running" for job in _jobs.values()) >= 2:
        raise HTTPException(409, "Historical replay is busy. Try again when a running replay finishes.")
    # Retain a small number of completed results, keeping active jobs intact.
    for key in list(_jobs):
        if len(_jobs) < 8:
            break
        if _jobs[key]["status"] != "running":
            _jobs.pop(key)
    job_id = str(uuid4())
    snapshots = getattr(payload, "snapshots", None)
    total = len(snapshots) if snapshots is not None else (payload.end_date - payload.start_date).days + 1
    job = {"owner": owner, "job_id": job_id, "status": "running", "processed": 0,
           "total": total, "unit": "snapshots" if snapshots is not None else "sessions", "date": None}
    _jobs[job_id] = job
    _persist(job)

    def progress(processed, total, day):
        job.update(processed=processed, total=total, date=day)
        if _is_cancelled(job):
            job["status"] = "cancelled"
        _persist(job)

    async def run():
        try:
            if snapshots is not None:
                from app.delta_neutral.service import replay

                def tracked():
                    for index, snapshot in enumerate(snapshots):
                        if _is_cancelled(job):
                            job["status"] = "cancelled"
                            return
                        yield snapshot
                        job["processed"] = index + 1
                        _persist(job)

                job["result"] = await asyncio.to_thread(
                    replay, tracked(), payload.symbol, payload.lots_per_leg, payload.combined_stop_loss_usd,
                    target=payload.combined_take_profit_usd, stop_unit=payload.combined_sl_unit,
                    target_unit=payload.combined_tp_unit,
                    expiry_mode=getattr(payload, "expiry_mode", "daily"),
                    target_delta=getattr(payload, "target_delta", 0.25),
                    roll_ratio=getattr(payload, "roll_ratio", 3.0),
                    max_delta_diff=getattr(payload, "max_delta_diff", 0.03),
                )
                if job["status"] != "cancelled":
                    job["status"] = "completed"
                _persist(job)
                return
            result = await historical_range(
                payload.symbol, payload.start_date, payload.end_date, payload.entry_time_ist,
                payload.lots_per_leg, payload.combined_stop_loss_usd,
                target=payload.combined_take_profit_usd, stop_unit=payload.combined_sl_unit,
                target_unit=payload.combined_tp_unit,
                expiry_mode=getattr(payload, "expiry_mode", "daily"),
                target_delta=getattr(payload, "target_delta", 0.25),
                roll_ratio=getattr(payload, "roll_ratio", 3.0),
                max_delta_diff=getattr(payload, "max_delta_diff", 0.03),
                progress=progress)
            if job["status"] != "cancelled":
                job["result"] = result
                job["status"] = "completed"
            _persist(job)
        except asyncio.CancelledError:
            job["status"] = "cancelled"
            _persist(job)
            raise
        except Exception:
            job["status"] = "failed"
            job["error"] = "Historical data replay failed. Please retry."
            _persist(job)
            logger.exception("Delta Neutral historical job failed")

    job["task"] = asyncio.create_task(run())
    return _public(job)


def get(owner, job_id):
    job = _jobs.get(job_id)
    if job is not None:
        if job["owner"] != owner:
            raise HTTPException(404, "Historical replay not found.")
        return _public(job)
    stored = _load(job_id)
    if not stored or stored.get("owner") != owner:
        raise HTTPException(404, "Historical replay not found.")
    return _public(stored)


def cancel(owner, job_id):
    job = _jobs.get(job_id)
    if job is not None:
        if job["owner"] != owner:
            raise HTTPException(404, "Historical replay not found.")
        if job["status"] == "running":
            job["task"].cancel()
            job["status"] = "cancelled"
            _persist(job)
        return _public(job)
    stored = _load(job_id)
    if not stored or stored.get("owner") != owner:
        raise HTTPException(404, "Historical replay not found.")
    if stored.get("status") == "running":
        stored["status"] = "cancelled"
        _persist(stored)
    return _public(stored)
