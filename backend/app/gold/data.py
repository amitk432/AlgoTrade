"""Gold historical data: resumable candle ingestion, immutable partitions, pinned snapshots and integrity audit.

Layout under settings.gold_data_dir:
  raw/<kind>/<symbol>/<start>_<end>.json.gz      every API page exactly as received (never rewritten)
  candles/<kind>/<symbol>/<YYYY-MM>-<sha8>.parquet normalized, content-addressed (a rewrite = a new file)
  manifest/<kind>_<symbol>.json                  fetched windows, current partition per month, errors
  snapshots/<id>.json                            pinned file lists; backtests read only these

What exists publicly (verified 2026-12-04, see docs/gold/EXCHANGE_SPEC.md): 1-minute OHLCV for the traded
contract, MARK:, FUNDING: and the spot index from GET /v2/history/candles, from listing onwards. Historical
trade ticks are NOT available publicly (GET /v2/trades returns the last 50 only) — ticks come only from the
live recorder going forward. Nothing here fabricates ticks from candles.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import random
import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

import duckdb
import httpx

from app.core.analytics import duckdb_config
from app.core.config import settings

API = "https://api.india.delta.exchange"
WINDOW_CANDLES = 1999  # docs: "upto 2000 candles maximum"; 1999-minute windows can never be truncated
MIN_REQUEST_GAP_S = 0.35  # ~3 req/s x 3 units = ~2,700 units / 5 min of the 20,000 public per-IP budget
SCHEMA_VERSION = 1

# kind -> how the candle symbol is formed from the product symbol (index uses the product's spot index)
KINDS = {
    "trade": "{symbol}",
    "mark": "MARK:{symbol}",
    "funding": "FUNDING:{symbol}",
    "index": "{index}",
}


def root() -> Path:
    return settings.gold_data_dir


def candle_symbol(kind: str, symbol: str, index: str) -> str:
    return KINDS[kind].format(symbol=symbol, index=index)


def _atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------------------------------- manifest


@dataclass
class Manifest:
    kind: str
    symbol: str
    windows: list[list[int]] = field(default_factory=list)  # fetched [start_s, end_s] (inclusive request bounds)
    partitions: dict[str, str] = field(default_factory=dict)  # "YYYY-MM" -> current parquet filename
    pages: int = 0
    errors: list[str] = field(default_factory=list)

    @property
    def path(self) -> Path:
        return root() / "manifest" / f"{self.kind}_{self.symbol.replace(':', '_')}.json"

    @classmethod
    def load(cls, kind: str, symbol: str) -> Manifest:
        m = cls(kind, symbol)
        if m.path.is_file():
            data = json.loads(m.path.read_text())
            m.windows, m.partitions = data["windows"], data["partitions"]
            m.pages, m.errors = data.get("pages", 0), data.get("errors", [])
        return m

    def save(self) -> None:
        body = {
            "kind": self.kind, "symbol": self.symbol, "schema_version": SCHEMA_VERSION, "windows": self.windows,
            "partitions": self.partitions, "pages": self.pages, "errors": self.errors[-50:],
        }
        _atomic_write(self.path, json.dumps(body, indent=1).encode())

    def covered(self, start: int, end: int) -> bool:
        return any(a <= start and end <= b for a, b in self.windows)


def plan_windows(start_s: int, end_s: int, manifest: Manifest) -> list[tuple[int, int]]:
    """1999-minute request windows over [start, end] (minute-aligned), skipping ones already fetched.
    Consecutive windows share their boundary minute, so an exclusive `end` on the API side loses nothing."""
    step = WINDOW_CANDLES * 60
    start_s -= start_s % 60
    out = []
    w = start_s
    while w <= end_s:
        e = min(w + step, end_s)
        if not manifest.covered(w, e):
            out.append((w, e))
        w += step
    return out


def last_complete_minute(now: float | None = None) -> int:
    """Open time of the newest *finished* 1m candle: a candle opened at t covers [t, t+60)."""
    now = time.time() if now is None else now
    return int(now // 60) * 60 - 60


# --------------------------------------------------------------------------------------------- fetching


class RateLimitedError(RuntimeError):
    pass


def fetch_page(client: httpx.Client, csym: str, start: int, end: int, *, attempts: int = 6) -> list[dict]:
    """One candle page with retry: exponential backoff + jitter, honouring X-RATE-LIMIT-RESET on 429."""
    delay = 1.0
    for attempt in range(attempts):
        try:
            resp = client.get(
                f"{API}/v2/history/candles", params={"resolution": "1m", "symbol": csym, "start": start, "end": end}
            )
            if resp.status_code == 429:
                reset_ms = float(resp.headers.get("X-RATE-LIMIT-RESET") or 2000)
                time.sleep(reset_ms / 1000 + random.uniform(0, 0.5))
                continue
            resp.raise_for_status()
            body = resp.json()
            if not body.get("success", True):
                raise RuntimeError(f"Delta error: {body.get('error')}")
            rows = body.get("result") or []
            if len(rows) > WINDOW_CANDLES + 1:
                raise RuntimeError(f"page larger than requested window ({len(rows)} rows); refusing")
            return rows
        except (httpx.TransportError, httpx.HTTPStatusError, ValueError) as exc:
            if attempt == attempts - 1:
                raise RuntimeError(f"{csym} {start}-{end}: {exc}") from exc
            time.sleep(delay + random.uniform(0, delay / 2))
            delay = min(delay * 2, 30)
    raise RateLimitedError(f"{csym} {start}-{end}: still rate limited after {attempts} attempts")


@dataclass
class SyncPlan:
    kind: str
    symbol: str
    candle_symbol: str
    start_s: int
    end_s: int
    windows: list[tuple[int, int]]

    @property
    def requests(self) -> int:
        return len(self.windows)

    def describe(self) -> dict:
        return {
            "kind": self.kind, "symbol": self.candle_symbol,
            "from": datetime.fromtimestamp(self.start_s, UTC).isoformat(),
            "to": datetime.fromtimestamp(self.end_s, UTC).isoformat(),
            "requests": self.requests,
            "est_seconds": round(self.requests * (MIN_REQUEST_GAP_S + 0.3)),
            "est_raw_bytes": self.requests * 60_000,  # measured ~55-60 KB gz per full 1999-candle page
            "rate_units": self.requests * 3,
        }


def make_plan(kind: str, symbol: str, index: str, start_s: int, end_s: int | None = None) -> SyncPlan:
    end_s = last_complete_minute() if end_s is None else min(end_s, last_complete_minute())
    csym = candle_symbol(kind, symbol, index)
    m = Manifest.load(kind, csym)
    return SyncPlan(kind, symbol, csym, start_s, end_s, plan_windows(start_s, end_s, m))


def run_plan(plan: SyncPlan, *, client: httpx.Client | None = None, should_stop=lambda: False, progress=None) -> dict:
    """Download missing windows (resumable: the manifest records each finished page), then rebuild the
    affected monthly partitions. Safe to interrupt and rerun; reruns fetch only what is missing."""
    m = Manifest.load(plan.kind, plan.candle_symbol)
    own = client is None
    client = client or httpx.Client(timeout=30)
    touched: set[str] = set()
    fetched = 0
    try:
        for i, (s, e) in enumerate(plan.windows):
            if should_stop():
                break
            t0 = time.monotonic()
            try:
                rows = fetch_page(client, plan.candle_symbol, s, e)
            except RuntimeError as exc:
                m.errors.append(f"{datetime.now(UTC).isoformat()} {exc}")
                m.save()
                continue
            raw = root() / "raw" / plan.kind / plan.candle_symbol.replace(":", "_") / f"{s}_{e}.json.gz"
            payload = {"request": {"symbol": plan.candle_symbol, "start": s, "end": e, "resolution": "1m"},
                       "retrieved_at": datetime.now(UTC).isoformat(), "rows": rows}
            _atomic_write(raw, gzip.compress(json.dumps(payload).encode()))
            m.windows.append([s, e])
            m.pages += 1
            m.save()
            fetched += 1
            for r in rows:
                touched.add(datetime.fromtimestamp(int(r["time"]), UTC).strftime("%Y-%m"))
            if progress:
                progress(i + 1, len(plan.windows))
            time.sleep(max(0.0, MIN_REQUEST_GAP_S - (time.monotonic() - t0)))
    finally:
        if own:
            client.close()
    rebuilt = rebuild_partitions(plan.kind, plan.candle_symbol, touched)
    return {"pages_fetched": fetched, "partitions_rebuilt": rebuilt, "errors": m.errors[-5:]}


# --------------------------------------------------------------------------------------------- partitions


def _raw_rows(kind: str, csym: str) -> dict[int, tuple[dict, str]]:
    """All raw rows by open time; the most recently retrieved page wins (a late revision of an edge candle).
    Conflicting values are counted, not silently merged."""
    by_time: dict[int, tuple[dict, str]] = {}
    for f in sorted((root() / "raw" / kind / csym.replace(":", "_")).glob("*.json.gz")):
        page = json.loads(gzip.decompress(f.read_bytes()))
        got = page["retrieved_at"]
        for r in page["rows"]:
            t = int(r["time"])
            prev = by_time.get(t)
            if prev is None or got >= prev[1]:
                by_time[t] = (r, got)
    return by_time


def rebuild_partitions(kind: str, csym: str, months: set[str] | None = None) -> list[str]:
    """Write normalized monthly parquet files (content-addressed) for the given months (all if None)."""
    rows = _raw_rows(kind, csym)
    by_month: dict[str, list[tuple]] = defaultdict(list)
    for t, (r, _) in rows.items():
        mon = datetime.fromtimestamp(t, UTC).strftime("%Y-%m")
        if months is None or mon in months:
            vol = r.get("volume")
            by_month[mon].append((t, float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"]),
                                  None if vol is None else float(vol), t + 60))
    m = Manifest.load(kind, csym)
    out_dir = root() / "candles" / kind / csym.replace(":", "_")
    out_dir.mkdir(parents=True, exist_ok=True)
    written = []
    for mon, items in sorted(by_month.items()):
        items.sort()
        csv_tmp = out_dir / f".{mon}.csv.tmp"  # executemany is ~100x slower than a CSV bulk load
        csv_tmp.write_text("".join(",".join("" if v is None else repr(v) for v in row) + "\n" for row in items))
        tmp = out_dir / f".{mon}.parquet.tmp"
        con = duckdb.connect(config=duckdb_config())
        try:
            con.execute(
                f"COPY (SELECT * FROM read_csv('{csv_tmp}', header=false, columns={{'time_s':'BIGINT','open':'DOUBLE',"
                "'high':'DOUBLE','low':'DOUBLE','close':'DOUBLE','volume':'DOUBLE','available_s':'BIGINT'}) "
                f"ORDER BY time_s) TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)"
            )
        finally:
            con.close()
            csv_tmp.unlink(missing_ok=True)
        digest = _sha256(tmp)[:8]
        final = out_dir / f"{mon}-{digest}.parquet"
        if final.exists():
            tmp.unlink()
        else:
            tmp.replace(final)  # old month files stay: pinned snapshots may reference them
        m.partitions[mon] = final.name
        written.append(final.name)
    m.save()
    return written


# --------------------------------------------------------------------------------------------- snapshots


def create_snapshot(symbol: str, index: str, kinds=("trade", "mark", "funding", "index")) -> dict:
    """Pin the current partition files (with checksums) of each series. Backtests read only pinned files."""
    files = {}
    for kind in kinds:
        csym = candle_symbol(kind, symbol, index)
        m = Manifest.load(kind, csym)
        base = root() / "candles" / kind / csym.replace(":", "_")
        files[kind] = [
            {"path": str((base / name).relative_to(root())), "sha256": _sha256(base / name)}
            for _, name in sorted(m.partitions.items())
        ]
    body = {"symbol": symbol, "index": index, "files": files, "schema_version": SCHEMA_VERSION}
    snap_id = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:16]
    body = {"id": snap_id, "created_at": datetime.now(UTC).isoformat(), **body}
    path = root() / "snapshots" / f"{snap_id}.json"
    if not path.exists():
        _atomic_write(path, json.dumps(body, indent=1).encode())
    return body


def load_snapshot(snap_id: str) -> dict:
    snap = json.loads((root() / "snapshots" / f"{snap_id}.json").read_text())
    for kind, items in snap["files"].items():
        for item in items:
            rel = item if isinstance(item, str) else item["path"]
            p = root() / rel
            if not p.exists():
                raise RuntimeError(f"snapshot {snap_id}: {kind} file {rel} missing on disk")
            if isinstance(item, dict) and _sha256(p) != item["sha256"]:
                raise RuntimeError(f"snapshot {snap_id}: {kind} file {rel} changed on disk")
    return snap


def latest_snapshot(symbol: str) -> dict | None:
    snaps = []
    for p in (root() / "snapshots").glob("*.json"):
        s = json.loads(p.read_text())
        if s["symbol"] == symbol:
            snaps.append(s)
    return max(snaps, key=lambda s: s["created_at"]) if snaps else None


def read_series(snap: dict, kind: str, start_s: int | None = None, end_s: int | None = None) -> list[tuple]:
    """(time_s, open, high, low, close, volume) rows of one series from a pinned snapshot, time-ordered."""
    paths = [str(root() / (i if isinstance(i, str) else i["path"])) for i in snap["files"].get(kind, [])]
    if not paths:
        return []
    where, params = [], []
    if start_s is not None:
        where.append("time_s >= ?")
        params.append(start_s)
    if end_s is not None:
        where.append("time_s < ?")
        params.append(end_s)
    sql = "SELECT time_s, open, high, low, close, volume FROM read_parquet(?)"
    if where:
        sql += " WHERE " + " AND ".join(where)
    con = duckdb.connect(config=duckdb_config())
    try:
        return con.execute(sql + " ORDER BY time_s", [paths, *params]).fetchall()
    finally:
        con.close()


def series_bounds(snap: dict, kind: str):
    paths = [str(root() / (item if isinstance(item, str) else item["path"])) for item in snap["files"].get(kind, [])]
    if not paths:
        return None, None
    with duckdb.connect(config=duckdb_config()) as con:
        return con.execute("SELECT min(time_s), max(time_s) FROM read_parquet(?)", [paths]).fetchone()


@dataclass
class ReplaySeries:
    """Re-iterable snapshot. Each pass reads two weeks of candles at a time."""
    snap: dict
    kind: str
    start: int
    end: int

    def __iter__(self):
        window = 14 * 86400
        for start in range(self.start, self.end, window):
            yield from read_series(self.snap, self.kind, start, min(start + window, self.end))


class ReplayMarks:
    """Exact timestamp lookups for monotonically increasing replay times."""
    def __init__(self, series: ReplaySeries):
        self.rows = iter(series)
        self.row = next(self.rows, None)

    def get(self, stamp: int):
        while self.row and self.row[0] < stamp:
            self.row = next(self.rows, None)
        return self.row[1:5] if self.row and self.row[0] == stamp else None
