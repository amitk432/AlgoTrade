"""Immutable single-symbol bar snapshots. Only trusted local CLI publishes data."""

import hashlib
import json
import math
import os
import shutil
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

SECONDS = {
    "M1": 60,
    "M5": 300,
    "M15": 900,
    "M30": 1800,
    "H1": 3600,
    "H4": 14400,
    "D1": 86400,
}
MAX_ROWS = 2_000_000
MAX_BYTES = 256 * 1024 * 1024
FIELDS = (
    "time",
    "open",
    "high",
    "low",
    "close",
    "tick_volume",
    "spread",
    "real_volume",
)


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def connection():
    import duckdb

    return duckdb.connect(
        config={
            "threads": 1,
            "memory_limit": os.getenv("MT5_QUERY_MEMORY_LIMIT", "256MB"),
        }
    )


def write_bars(path, rows):
    with connection() as db:
        db.execute(
            "CREATE TABLE bars(time BIGINT, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, "
            "tick_volume BIGINT, spread BIGINT, real_volume BIGINT)"
        )
        db.executemany("INSERT INTO bars VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows)
        db.execute("COPY bars TO ? (FORMAT PARQUET)", [str(path)])


def validate(folder):
    for name in ("manifest.json", "bars.parquet"):
        path = folder / name
        if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_BYTES:
            raise ValueError("Invalid snapshot file")
    if (folder / "manifest.json").stat().st_size > 65536:
        raise ValueError("Manifest too large")
    manifest = json.loads((folder / "manifest.json").read_text())
    UUID(manifest["dataset_id"])
    if manifest["schema_version"] != 1 or manifest["source"] not in (
        "mt5",
        "synthetic",
    ):
        raise ValueError("Unsupported snapshot version or source")
    if manifest["sha256"] != digest(folder / "bars.parquet"):
        raise ValueError("Snapshot hash mismatch")
    allowed = {
        "schema_version",
        "dataset_id",
        "source",
        "broker",
        "server_alias",
        "timeframe",
        "start",
        "end",
        "sha256",
        "spec",
        "library_version",
        "terminal_build",
        "max_bars",
        "exported_at_utc",
    }
    if set(manifest) - allowed:
        raise ValueError("Unexpected snapshot metadata")
    spec = manifest["spec"]
    allowed_spec = {
        "symbol",
        "calc_mode",
        "chart_mode",
        "profit_currency",
        "margin_currency",
        "point",
        "contract_size",
        "volume_min",
        "volume_max",
        "volume_step",
        "volume_limit",
        "digits",
        "tick_size",
        "captured_at",
        "currency_base",
        "margin_initial",
        "margin_maintenance",
        "tick_value_profit",
        "tick_value_loss",
        "swap_mode",
        "swap_long",
        "swap_short",
        "swap_triple_day",
    }
    if set(spec) - allowed_spec:
        raise ValueError("Unexpected contract metadata")
    if (
        not isinstance(manifest["start"], int)
        or not isinstance(manifest["end"], int)
        or not 0 <= manifest["start"] < manifest["end"] <= 4102444800
    ):
        raise ValueError("Invalid requested coverage")
    if not isinstance(spec["symbol"], str) or not 1 <= len(spec["symbol"]) <= 32:
        raise ValueError("Invalid symbol")
    seconds = SECONDS[manifest["timeframe"]]
    with connection() as db:
        path = str(folder / "bars.parquet")
        columns = db.execute(
            "DESCRIBE SELECT * FROM read_parquet(?)", [path]
        ).fetchall()
        if [row[0] for row in columns] != list(FIELDS) or [
            row[1] for row in columns
        ] != [
            "BIGINT",
            "DOUBLE",
            "DOUBLE",
            "DOUBLE",
            "DOUBLE",
            "BIGINT",
            "BIGINT",
            "BIGINT",
        ]:
            raise ValueError("Invalid bar schema")
        count, first, last, invalid, gaps = db.execute(
            """
            SELECT count(*), min(time), max(time), count(*) FILTER (WHERE
              time IS NULL OR open IS NULL OR high IS NULL OR low IS NULL OR close IS NULL OR
              NOT isfinite(open) OR NOT isfinite(high) OR NOT isfinite(low) OR NOT isfinite(close)
              OR low <= 0 OR low > least(open, close) OR high < greatest(open, close)
              OR spread IS NULL OR tick_volume IS NULL OR real_volume IS NULL
              OR spread < 0 OR tick_volume < 0 OR real_volume < 0 OR time <= prev OR time-prev < ?),
              count(*) FILTER (WHERE time-prev != ?)
            FROM (SELECT *, lag(time) OVER () AS prev FROM read_parquet(?))
            """,
            [seconds, seconds, path],
        ).fetchone()
    if not count or count > MAX_ROWS or invalid or not math.isfinite(float(last)):
        raise ValueError("Invalid, duplicate or excessive bars")
    if first < manifest["start"] or last + seconds > min(
        manifest["end"], int(datetime.now(UTC).timestamp())
    ):
        raise ValueError("Bars outside closed requested coverage")
    manifest.update(
        rows=count,
        first=first,
        last=last,
        gaps=gaps,
        partial=bool(
            gaps or first > manifest["start"] or last + seconds < manifest["end"]
        ),
    )
    return manifest


def publish(source, root, owner):
    source, root = Path(source), Path(root)
    if source.is_symlink():
        raise ValueError("Symlink snapshot")
    root.mkdir(parents=True, exist_ok=True)
    disk = shutil.disk_usage(root)
    if disk.free < max(512 * 1024 * 1024, disk.total // 5):
        raise ValueError("Insufficient free disk")
    with tempfile.TemporaryDirectory(dir=root) as stage:
        staging = Path(stage) / "snapshot"
        staging.mkdir()
        for name in ("manifest.json", "bars.parquet"):
            path = source / name
            if (
                path.is_symlink()
                or not path.is_file()
                or path.stat().st_size > MAX_BYTES
            ):
                raise ValueError("Invalid export file")
            shutil.copyfile(path, staging / name)
        manifest = validate(staging)
        manifest["owner"] = owner
        manifest["dataset_sha256"] = hashlib.sha256(
            canonical(manifest).encode()
        ).hexdigest()
        (staging / "manifest.json").write_text(canonical(manifest))
        target = root / str(UUID(manifest["dataset_id"]))
        if target.exists():
            if (
                target.is_symlink()
                or json.loads((target / "manifest.json").read_text()) != manifest
            ):
                raise ValueError("Snapshot ID conflict")
        else:
            staging.rename(target)
    return manifest


def datasets(root, owner):
    items = []
    for path in Path(root).glob("*/manifest.json"):
        if path.is_symlink() or path.parent.is_symlink():
            continue
        try:
            _, item = get_dataset(root, path.parent.name, owner)
            if item["owner"] == owner:
                items.append({k: v for k, v in item.items() if k != "owner"})
        except (ValueError, KeyError, OSError):
            continue
    return sorted(
        items,
        key=lambda item: (item.get("exported_at_utc") or "", item.get("last", 0)),
        reverse=True,
    )[:100]


def get_dataset(root, dataset_id, owner):
    folder = Path(root) / str(UUID(str(dataset_id)))
    if folder.is_symlink() or (folder / "manifest.json").is_symlink():
        raise ValueError("Dataset unavailable")
    if (folder / "manifest.json").stat().st_size > 65536:
        raise ValueError("Manifest too large")
    item = json.loads((folder / "manifest.json").read_text())
    if item["owner"] != owner:
        raise ValueError("Dataset unavailable")
    pin = item.pop("dataset_sha256")
    if hashlib.sha256(canonical(item).encode()).hexdigest() != pin:
        raise ValueError("Invalid dataset manifest")
    item["dataset_sha256"] = pin
    return folder, item


def read_bars(folder, manifest, start, end, limit):
    path = folder / "bars.parquet"
    if path.is_symlink() or digest(path) != manifest["sha256"]:
        raise ValueError("Snapshot integrity failure")
    with connection() as db:
        rows = db.execute(
            "SELECT * FROM read_parquet(?) WHERE time >= ? AND time <= ? ORDER BY time LIMIT ?",
            [str(path), start, end - SECONDS[manifest["timeframe"]], limit + 1],
        ).fetchall()
    if not rows or len(rows) > limit:
        raise ValueError("No bars or bar limit exceeded")
    return rows


def coverage(folder, manifest, start, end):
    if (folder / "bars.parquet").is_symlink() or digest(
        folder / "bars.parquet"
    ) != manifest["sha256"]:
        raise ValueError("Snapshot integrity failure")
    seconds = SECONDS[manifest["timeframe"]]
    with connection() as db:
        return db.execute(
            """SELECT count(*), min(time), max(time), count(*) FILTER (WHERE time-prev != ?)
            FROM (SELECT time, lag(time) OVER (ORDER BY time) prev FROM read_parquet(?) WHERE time >= ? AND time <= ?)""",
            [seconds, str(folder / "bars.parquet"), start, end - seconds],
        ).fetchone()


def list_catalogs(roots, owner):
    items = [item for root in roots for item in datasets(root, owner)]
    return sorted(
        items,
        key=lambda item: (item.get("exported_at_utc") or "", item.get("last", 0)),
        reverse=True,
    )[:100]


def find_dataset(roots, dataset_id, owner):
    for root in roots:
        try:
            return get_dataset(root, dataset_id, owner)
        except FileNotFoundError:
            continue
    raise ValueError("Dataset unavailable")
