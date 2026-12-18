"""Trusted local operator import and deterministic synthetic snapshot generation."""

import argparse
from pathlib import Path
from uuid import uuid4

from app.mt5_research.catalog import canonical, digest, publish, write_bars


def fixture(folder):
    folder.mkdir(parents=True, exist_ok=False)
    start = 1735689600
    rows = [
        (
            start + i * 900,
            100 + i / 100,
            101 + i / 100,
            99 + i / 100,
            100.5 + i / 100,
            10,
            2,
            0,
        )
        for i in range(96)
    ]
    write_bars(folder / "bars.parquet", rows)
    manifest = {
        "schema_version": 1,
        "dataset_id": str(uuid4()),
        "source": "synthetic",
        "broker": "Synthetic fixture",
        "timeframe": "M15",
        "start": start,
        "end": start + 96 * 900,
        "sha256": digest(folder / "bars.parquet"),
        "spec": {
            "symbol": "MOCK",
            "calc_mode": "CFDLEVERAGE",
            "chart_mode": 0,
            "profit_currency": "USD",
            "margin_currency": "USD",
            "point": "0.01",
            "contract_size": "100",
            "volume_min": "0.01",
            "volume_max": "10",
            "volume_step": "0.01",
        },
    }
    (folder / "manifest.json").write_text(canonical(manifest))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument(
        "--owner", type=int, help="Existing user ID; omit for operator-only access"
    )
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()
    if args.fixture:
        fixture(args.source)
    result = publish(args.source, args.destination, args.owner)
    print(result["dataset_id"])
