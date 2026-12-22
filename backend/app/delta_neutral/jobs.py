"""Bounded process-local historical jobs for long date ranges."""
import asyncio
from uuid import uuid4

from fastapi import HTTPException

from app.delta_neutral.history import historical_range

_jobs = {}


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

    def progress(processed, total, day):
        job.update(processed=processed, total=total, date=day)

    async def run():
        try:
            if snapshots is not None:
                from app.delta_neutral.service import replay

                def tracked():
                    for index, snapshot in enumerate(snapshots):
                        if job["status"] == "cancelled":
                            return
                        yield snapshot
                        job["processed"] = index + 1

                job["result"] = await asyncio.to_thread(
                    replay, tracked(), payload.symbol, payload.lots_per_leg, payload.combined_stop_loss_usd,
                    target=payload.combined_take_profit_usd, stop_unit=payload.combined_sl_unit,
                    target_unit=payload.combined_tp_unit,
                    expiry_mode=getattr(payload, "expiry_mode", "daily"),
                    target_delta=getattr(payload, "target_delta", 0.25),
                    roll_ratio=getattr(payload, "roll_ratio", 3.0),
                )
                job["status"] = "completed"
                return
            job["result"] = await historical_range(
                payload.symbol, payload.start_date, payload.end_date, payload.entry_time_ist,
                payload.lots_per_leg, payload.combined_stop_loss_usd,
                target=payload.combined_take_profit_usd, stop_unit=payload.combined_sl_unit,
                target_unit=payload.combined_tp_unit,
                expiry_mode=getattr(payload, "expiry_mode", "daily"),
                target_delta=getattr(payload, "target_delta", 0.25),
                roll_ratio=getattr(payload, "roll_ratio", 3.0),
                progress=progress)
            job["status"] = "completed"
        except asyncio.CancelledError:
            job["status"] = "cancelled"
            raise
        except Exception:
            job["status"] = "failed"
            job["error"] = "Historical data replay failed. Please retry."
            import logging
            logging.getLogger(__name__).exception("Delta Neutral historical job failed")

    job["task"] = asyncio.create_task(run())
    return get(owner, job_id)


def get(owner, job_id):
    job = _jobs.get(job_id)
    if not job or job["owner"] != owner:
        raise HTTPException(404, "Historical replay not found.")
    return {k: v for k, v in job.items() if k not in ("owner", "task")}


def cancel(owner, job_id):
    get(owner, job_id)
    job = _jobs[job_id]
    if job["status"] == "running":
        job["task"].cancel()
        job["status"] = "cancelled"
    return get(owner, job_id)
