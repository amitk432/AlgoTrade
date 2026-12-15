"""Bounded lifetime file exports on the API/worker shared volume."""
from pathlib import Path
from time import time
from uuid import UUID

from app.core.config import settings


def export_path(job_id: UUID, *, json_result=False) -> Path:
    suffix = ".json" if json_result else ".csv.gz"
    return settings.backtest_export_dir / f"{job_id}{suffix}"


def expire_exports(ttl: int) -> None:
    cutoff = time() - ttl
    for path in settings.backtest_export_dir.glob("*"):
        try:
            is_json = path.suffix == ".json"
            job_id = UUID(path.name.removesuffix(".json" if is_json else ".csv.gz"))
            if path == export_path(job_id, json_result=is_json) and path.stat().st_mtime < cutoff:
                path.unlink(missing_ok=True)
        except (ValueError, FileNotFoundError):
            continue
