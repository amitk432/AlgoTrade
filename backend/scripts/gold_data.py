"""Gold data CLI: discover spec, plan/sync candles, snapshot, audit.

  python -m scripts.gold_data spec    --symbol XAUTUSD
  python -m scripts.gold_data plan    --symbol XAUTUSD            # dry run: windows, requests, est. time/bytes
  python -m scripts.gold_data sync    --symbol XAUTUSD [--kinds trade,mark,funding,index]
  python -m scripts.gold_data snapshot --symbol XAUTUSD
  python -m scripts.gold_data audit   --symbol XAUTUSD [--snapshot ID]

Public, unauthenticated endpoints only. Reruns resume from the manifest.
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import UTC, datetime

from app.gold import data, quality
from app.gold.instruments import fetch_spec, load_spec


def _spec(symbol: str, refresh: bool = False):
    spec = None if refresh else load_spec(symbol)
    return spec or fetch_spec(symbol)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("command", choices=["spec", "plan", "sync", "snapshot", "audit"])
    ap.add_argument("--symbol", default="XAUTUSD")
    ap.add_argument("--kinds", default="trade,mark,funding,index")
    ap.add_argument("--snapshot")
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    kinds = a.kinds.split(",")

    if a.command == "spec":
        spec = fetch_spec(a.symbol)
        print(json.dumps({**spec.to_json(), "version": spec.version, "problems": spec.problems()}, indent=1))
        return 0

    spec = _spec(a.symbol)
    start = int(spec.launch_time.timestamp())
    if a.command in ("plan", "sync"):
        plans = [data.make_plan(k, a.symbol, spec.spot_index, start - 6 * 3600) for k in kinds]
        print(json.dumps([p.describe() for p in plans], indent=1))
        if a.command == "sync":
            for p in plans:
                res = data.run_plan(p, progress=lambda i, n, k=p.kind: print(f"  {k}: {i}/{n}", file=sys.stderr)
                                    if i % 20 == 0 or i == n else None)
                print(p.kind, json.dumps(res))
        return 0
    if a.command == "snapshot":
        snap = data.create_snapshot(a.symbol, spec.spot_index)
        print(json.dumps({"id": snap["id"], "files": {k: len(v) for k, v in snap["files"].items()}}))
        return 0
    if a.command == "audit":
        snap = data.load_snapshot(a.snapshot) if a.snapshot else data.latest_snapshot(a.symbol)
        if snap is None:
            print("no snapshot; run `snapshot` first", file=sys.stderr)
            return 1
        through = max(r[0] for r in data.read_series(snap, "mark")) if snap["files"].get("mark") else start
        rep = quality.audit_snapshot(snap, spec.tick_size, start, through)
        rep["audited_at"] = datetime.now(UTC).isoformat()
        out = a.out or str(data.root() / "reports" / f"audit_{snap['id']}.json")
        data._atomic_write(data.Path(out), json.dumps(rep, indent=1).encode())
        print(json.dumps({"summary": rep["summary"], "kinds": {k: {x: v[x] for x in ("rows", "invalid", "first", "last")
                          if x in v} for k, v in rep["kinds"].items()}, "report": out}, indent=1))
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
