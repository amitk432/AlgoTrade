"""Build the local replay database from the supplied Delta BTC option trade CSVs."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.services.tick_import import convert

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("Options"))
    parser.add_argument(
        "--output", type=Path, default=Path("options-data/trades.duckdb")
    )
    args = parser.parse_args()
    convert(args.source, args.output)
