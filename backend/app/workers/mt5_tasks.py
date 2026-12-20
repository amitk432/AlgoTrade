import asyncio
import hashlib
import json

from redis import Redis

from app.core.config import settings
from app.db.database import sessions
from app.models.backtest_models import Backtest
from app.mt5_research.catalog import canonical, find_dataset, read_bars
from app.mt5_research.engine import RunConfig, simulate
from app.repositories.backtest_repository import MAX_OPEN_RESULT_BYTES
from app.workers.worker import worker

LOCK = "mt5:admission"


def release(redis, job_id):
    redis.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0",
        1,
        LOCK,
        job_id,
    )


@worker.task(
    bind=True,
    name="mt5.replay",
    time_limit=300,
    soft_time_limit=280,
    ignore_result=True,
    acks_late=False,
)
def replay(self, config, owner, pin):
    job_id = self.request.id
    key = f"mt5:job:{job_id}"
    with Redis.from_url(
        settings.redis_url,
        decode_responses=True,
        socket_connect_timeout=2,
        socket_timeout=3,
    ) as redis:
        if redis.get(LOCK) != job_id:
            return
        if not redis.set(f"mt5:started:{job_id}", "1", nx=True, ex=86400):
            return
        redis.hset(key, mapping={"state": "running", "progress": "0"})
        try:
            if not settings.mt5_enabled:
                raise ValueError("MT5 disabled")
            request = RunConfig.model_validate(config)
            folder, manifest = find_dataset(
                (settings.mt5_data_dir, settings.mt5_live_data_dir), request.dataset_id, owner
            )
            if manifest["dataset_sha256"] != pin:
                raise ValueError("Snapshot changed")
            result = simulate(
                read_bars(
                    folder, manifest, request.start, request.end, settings.mt5_max_bars
                ),
                manifest,
                request,
                progress=lambda pct: redis.hset(key, "progress", str(pct)),
            )
            result["config_sha256"] = hashlib.sha256(
                canonical([config, pin, result["engine_version"]]).encode()
            ).hexdigest()
            code = "MT5-" + job_id
            result["run_id"] = code
            payload = canonical(result)
            if len(payload.encode()) > MAX_OPEN_RESULT_BYTES:
                raise ValueError("Result too large")

            async def save():
                async with sessions.begin() as db:
                    metrics = result["metrics"]
                    db.add(
                        Backtest(
                            backtest_code=code,
                            mode="mt5",
                            user_id=owner,
                            symbol=manifest["spec"]["symbol"],
                            title=f"{manifest['spec']['symbol']} · {result['timeframe']} · {request.strategy.replace('_', ' ')}",
                            params_json=json.dumps(config),
                            result_json=payload,
                            params_hash=result["config_sha256"],
                            net_pnl_usd=metrics["net_pnl"],
                            return_pct=metrics["return_pct"],
                            drawdown_pct=metrics["max_drawdown_pct"],
                            trades_count=metrics["trade_count"],
                        )
                    )

            asyncio.run(save())
            redis.hset(
                key, mapping={"state": "succeeded", "run_id": code, "progress": "100"}
            )
        except Exception:  # noqa: BLE001 - sanitize infrastructure failures at boundary
            redis.hset(
                key,
                mapping={
                    "state": "failed",
                    "error": "Replay failed. Verify snapshot coverage, contract and cost assumptions.",
                },
            )
        finally:
            redis.expire(key, 86400)
            release(redis, job_id)
