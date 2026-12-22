"""Authenticated, owner-scoped offline research routes."""

import hashlib
import json
from typing import Annotated
from uuid import UUID, uuid4

from duckdb import Error as DuckDBError
from fastapi import APIRouter, Header, HTTPException, Query
from redis import Redis
from redis.exceptions import RedisError
from sqlalchemy import func, select
from sqlalchemy.orm import defer

from app.core.config import settings
from app.core.security import Account
from app.db.dependencies import Database
from app.models.backtest_models import Backtest
from app.mt5_research.catalog import (
    SECONDS,
    canonical,
    coverage,
    find_dataset,
    list_catalogs,
)
from app.mt5_research.engine import RunConfig, replay_interval, validate_contract
from app.repositories import backtest_repository as repo
from app.workers.mt5_tasks import LOCK, release, replay

router = APIRouter(prefix="/backtests/mt5")


def enabled():
    if not settings.mt5_enabled:
        raise HTTPException(503, "MT5 research is disabled")


def owner(account):
    return account.id if account else None


@router.get("/status")
def status(account: Account):
    return {"enabled": settings.mt5_enabled, "connector": "unknown"}


@router.get("/datasets")
def list_datasets(account: Account):
    enabled()
    return list_catalogs((settings.mt5_data_dir, settings.mt5_live_data_dir), owner(account))


@router.get("/datasets/{dataset_id}/coverage")
def dataset_coverage(dataset_id: UUID, account: Account):
    enabled()
    try:
        _, manifest = find_dataset((settings.mt5_data_dir, settings.mt5_live_data_dir), dataset_id, owner(account))
    except (ValueError, OSError, KeyError):
        raise HTTPException(404, "Dataset unavailable") from None
    return {key: value for key, value in manifest.items() if key != "owner"}


@router.get("/templates")
def templates(account: Account):
    enabled()
    return [
        {"id": "three_candle", "label": "Three-candle breakout"},
        {"id": "hold", "label": "Buy and hold"},
        {"id": "ema_cross", "label": "EMA crossover"},
        {"id": "fibo_split", "label": "Fibonacci 50/61.8 split"},
    ]


@router.post("/fibo-split")
def run_mt5_fibo_split(body: dict, account: Account):
    """Run causal split-entry Fibonacci Golden Zone (0.50 + 0.618) across timeframes on an MT5 dataset."""
    from datetime import UTC, datetime
    from decimal import Decimal

    import duckdb
    from pydantic import BaseModel, Field

    from app.gold.bars import SUPPORTED_TF_MIN
    from app.gold.fibo_split import run_fibo_split
    from app.gold.instruments import InstrumentSpec

    class Mt5FiboSplitRequest(BaseModel):
        dataset_id: UUID
        timeframes: list[int] = Field(default_factory=lambda: [1, 5, 15, 30, 60, 240], min_length=1, max_length=8)
        lookback: int = Field(default=50, ge=5, le=300)
        level_1: float = Field(default=0.50, gt=0.1, lt=0.9)
        level_2: float = Field(default=0.618, gt=0.15, lt=0.95)
        sl_buffer_pct: float = Field(default=0.05, ge=0.0, le=0.5)
        min_swing_pct: float = Field(default=0.25, ge=0.01, le=10.0)
        direction: str = "both"
        capital_usd: float = Field(default=1000.0, gt=0, le=10_000_000)
        leverage: float = Field(default=10.0, gt=0, le=100)
        risk_pct: float = Field(default=1.0, gt=0.05, le=5.0)
        pending_expire_bars: int = Field(default=12, ge=1, le=200)
        slippage_ticks: float = Field(default=1.0, ge=0, le=100)
        fee_multiplier: float = Field(default=1.0, ge=0, le=10)
        maker_entry: bool = True

    enabled()
    try:
        req = Mt5FiboSplitRequest.model_validate(body)
    except Exception as exc:
        raise HTTPException(422, str(exc)) from exc
    if req.level_1 >= req.level_2:
        raise HTTPException(422, "level_1 must be less than level_2.")
    try:
        folder, manifest = find_dataset((settings.mt5_data_dir, settings.mt5_live_data_dir), req.dataset_id, owner(account))
    except (ValueError, OSError, KeyError):
        raise HTTPException(404, "Dataset unavailable") from None

    native_min = SECONDS.get(manifest["timeframe"], 60) // 60
    tfs = sorted({int(tf) for tf in req.timeframes if int(tf) >= native_min and int(tf) % native_min == 0 and int(tf) in SUPPORTED_TF_MIN})
    if not tfs:
        raise HTTPException(422, f"Select timeframes >= dataset native timeframe ({manifest['timeframe']}).")

    parquet_path = folder / "bars.parquet"
    with duckdb.connect() as con:
        rows = con.execute(
            "SELECT epoch_s, open, high, low, close, COALESCE(volume, 0) FROM read_parquet(?) ORDER BY epoch_s ASC",
            [str(parquet_path)],
        ).fetchall()
    if not rows:
        raise HTTPException(422, "MT5 dataset has no candle rows.")

    raw_spec = manifest.get("spec") or {}
    sym = str(raw_spec.get("symbol") or "MT5")
    cv = Decimal(str(raw_spec.get("contract_size") or "1"))
    tick = Decimal(str(raw_spec.get("point") or "0.01"))
    if tick <= 0:
        tick = Decimal("0.01")
    inst = InstrumentSpec(
        symbol=sym,
        product_id=0,
        description=f"MT5 {manifest.get('broker', 'broker')} {sym}",
        contract_type="perpetual_futures",
        notional_type="vanilla",
        is_quanto=False,
        underlying=sym,
        quoting=str(raw_spec.get("profit_currency") or "USD"),
        settling=str(raw_spec.get("profit_currency") or "USD"),
        contract_value=cv,
        tick_size=tick,
        maker_fee_rate=Decimal(0),
        taker_fee_rate=Decimal("0.0001"),
        default_leverage=Decimal(str(req.leverage)),
        initial_margin_pct=Decimal(100) / Decimal(str(req.leverage)),
        maintenance_margin_pct=Decimal("0.5"),
        position_size_limit=1_000_000,
        price_band_pct=Decimal(10),
        funding_method="none",
        spot_index=sym,
        launch_time=datetime.fromtimestamp(int(rows[0][0]), UTC),
        state="live",
        trading_status="operational",
        retrieved_at=datetime.now(UTC),
        source=f"mt5:{manifest.get('broker', 'broker')}",
    )
    start_s = int(rows[0][0])
    end_s = int(rows[-1][0]) + native_min * 60
    results = [
        run_fibo_split(
            inst,
            rows,
            start_s,
            end_s,
            tf_min=tf,
            lookback=req.lookback,
            level_1=req.level_1,
            level_2=req.level_2,
            sl_buffer_pct=req.sl_buffer_pct,
            min_swing_pct=req.min_swing_pct,
            direction_mode=req.direction if req.direction in ("both", "long", "short") else "both",
            capital_usd=req.capital_usd,
            leverage=req.leverage,
            risk_pct=req.risk_pct,
            pending_expire_bars=req.pending_expire_bars,
            slippage_ticks=req.slippage_ticks,
            fee_multiplier=req.fee_multiplier,
            maker_entry=req.maker_entry,
        )
        for tf in tfs
    ]
    return {
        "symbol": sym,
        "snapshot_id": str(req.dataset_id),
        "start_date": datetime.fromtimestamp(start_s, UTC).strftime("%Y-%m-%d"),
        "end_date": datetime.fromtimestamp(end_s, UTC).strftime("%Y-%m-%d"),
        "config": req.model_dump(mode="json"),
        "results": results,
    }


@router.post("/run", status_code=202)
def run(
    config: RunConfig,
    account: Account,
    idempotency_key: Annotated[str | None, Header(max_length=128)] = None,
):
    enabled()
    uid = owner(account)
    try:
        folder, manifest = find_dataset((settings.mt5_data_dir, settings.mt5_live_data_dir), config.dataset_id, uid)
    except (ValueError, OSError, KeyError):
        raise HTTPException(404, "Dataset unavailable") from None
    if config.start < manifest["start"] or config.end > manifest["end"]:
        raise HTTPException(422, "Requested interval outside dataset")
    try:
        validate_contract(manifest, config)
        count, first, last, gaps = coverage(folder, manifest, config.start, config.end)
        if not count or count > settings.mt5_max_bars:
            raise ValueError("Empty interval or bar limit exceeded")
        if config.strict and (
            gaps
            or first != config.start
            or last + SECONDS[manifest["timeframe"]] != config.end
        ):
            raise ValueError("Incomplete coverage")
        interval = replay_interval(manifest, config)
        if config.strategy == "three_candle":
            required = max(3, (config.ema_period or 0) + 1, (config.rsi_period or 0) + 2)
            if count * SECONDS[manifest["timeframe"]] < interval * required:
                raise ValueError("Insufficient candles for this interval and indicators")
        if config.strategy == "ema_cross" and count <= config.slow:
            raise ValueError("Insufficient warmup")
    except (ValueError, KeyError, ArithmeticError, OSError, DuckDBError) as exc:
        raise HTTPException(
            422,
            str(exc)
            if isinstance(exc, ValueError)
            else "Invalid snapshot or contract assumptions",
        ) from None
    job_id = str(uuid4())
    key = f"mt5:job:{job_id}"
    request_hash = hashlib.sha256(
        canonical([config.model_dump(mode="json"), manifest["dataset_sha256"]]).encode()
    ).hexdigest()
    idem_key = (
        "mt5:idem:" + hashlib.sha256(f"{uid}:{idempotency_key}".encode()).hexdigest()
        if idempotency_key
        else None
    )
    try:
        with Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=3,
        ) as redis:
            if idem_key:
                existing = redis.get(idem_key)
                if existing:
                    previous_hash, previous_job = existing.split(":", 1)
                    if previous_hash != request_hash:
                        raise HTTPException(
                            409,
                            "Idempotency key already used with another configuration",
                        )
                    return {"job_id": previous_job, "state": "queued"}
            if not redis.set(LOCK, job_id, nx=True, ex=600):
                raise HTTPException(429, "MT5 research queue is busy")
            try:
                redis.hset(
                    key, mapping={"owner": str(uid), "state": "queued", "progress": "0"}
                )
                redis.expire(key, 86400)
                if idem_key:
                    redis.set(idem_key, f"{request_hash}:{job_id}", ex=86400)
                replay.apply_async(
                    args=[
                        config.model_dump(mode="json"),
                        uid,
                        manifest["dataset_sha256"],
                    ],
                    task_id=job_id,
                    queue="mt5",
                    expires=240,
                )
            except Exception:  # noqa: BLE001 - sanitize infrastructure failures at boundary
                redis.delete(key)
                if idem_key:
                    redis.delete(idem_key)
                release(redis, job_id)
                raise HTTPException(503, "MT5 queue unavailable") from None
    except RedisError:
        raise HTTPException(503, "MT5 queue unavailable") from None
    return {"job_id": job_id, "state": "queued"}


@router.get("/jobs/{job_id}")
async def job(job_id: UUID, account: Account, db: Database):
    enabled()
    # The persisted PostgreSQL row is authoritative after successful publication,
    # even if a worker dies before updating its transient Redis status.
    saved = await db.scalar(
        select(Backtest.backtest_code).where(
            Backtest.mode == "mt5",
            repo.owner_clause(account),
            Backtest.backtest_code == f"MT5-{job_id}",
        )
    )
    if saved:
        return {"state": "succeeded", "run_id": saved, "progress": "100"}
    try:
        with Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=3,
        ) as redis:
            data = redis.hgetall(f"mt5:job:{job_id}")
            if data.get("owner") != str(owner(account)):
                raise HTTPException(404, "Job unavailable")
            if data["state"] in ("queued", "running") and redis.get(LOCK) != str(
                job_id
            ):
                data.update(state="failed", error="Job expired or worker interrupted")
            return {k: v for k, v in data.items() if k != "owner"}
    except RedisError:
        raise HTTPException(503, "MT5 queue unavailable") from None


def scoped(account):
    return select(Backtest).where(Backtest.mode == "mt5", repo.owner_clause(account))


@router.get("/runs")
async def runs(db: Database, account: Account):
    enabled()
    rows = (
        await db.scalars(
            scoped(account)
            .options(defer(Backtest.result_json), defer(Backtest.runs_gz))
            .order_by(Backtest.id.desc())
            .limit(50)
        )
    ).all()
    creators = await repo.creators_by_user_id(
        db, {r.user_id for r in rows if r.user_id is not None}
    )
    return [
        {
            "run_id": r.backtest_code,
            "title": r.title,
            "run_by": repo.run_by_payload(r.user_id, creators),
        }
        for r in rows
    ]


@router.get("/runs/{code}")
async def open_run(code: str, db: Database, account: Account):
    enabled()
    size = await db.scalar(
        select(func.octet_length(Backtest.result_json)).where(
            Backtest.mode == "mt5",
            repo.owner_clause(account),
            Backtest.backtest_code == code,
        )
    )
    if size is not None and size > repo.MAX_OPEN_RESULT_BYTES:
        raise HTTPException(413, "Saved run is too large to open")
    row = await db.scalar(
        scoped(account)
        .where(
            Backtest.backtest_code == code,
            func.octet_length(Backtest.result_json) <= repo.MAX_OPEN_RESULT_BYTES,
        )
        .options(defer(Backtest.runs_gz))
    )
    if row is None:
        raise HTTPException(404, "Run unavailable")
    return json.loads(row.result_json)


@router.get("/runs/{code}/trades")
async def trades(
    code: str,
    db: Database,
    account: Account,
    offset: Annotated[int, Query(ge=0, le=500000)] = 0,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
):
    result = await open_run(code, db, account)
    rows = result["trades"]
    return {
        "total": len(rows),
        "offset": offset,
        "trades": rows[offset : offset + limit],
    }


@router.delete("/runs/{code}")
async def delete_run(code: str, db: Database, account: Account):
    enabled()
    row = await db.scalar(
        scoped(account)
        .where(Backtest.backtest_code == code)
        .options(defer(Backtest.result_json), defer(Backtest.runs_gz))
    )
    if row is None:
        raise HTTPException(404, "Run unavailable")
    await db.delete(row)
    return {"deleted": code}
