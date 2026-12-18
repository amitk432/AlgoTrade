"""Run on native Windows x64 with a signed-in MT5 terminal and separate venv."""

import argparse
import hashlib
import json
import os
import sys
import tempfile
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4


def collect(mt5, args):
    if not (mt5.initialize(args.terminal) if args.terminal else mt5.initialize()):
        raise ValueError("MT5 terminal unavailable")
    try:
        account, terminal = mt5.account_info(), mt5.terminal_info()
        if (
            not account
            or not terminal
            or not terminal.connected
            or str(account.login) != os.environ.get("MT5_EXPECTED_LOGIN")
            or account.server != os.environ.get("MT5_EXPECTED_SERVER")
        ):
            raise ValueError("Terminal identity mismatch or disconnected")
        if args.command == "doctor":
            print("Expected MT5 identity verified; terminal connected")
            return
        if args.command == "symbols":
            print("\n".join(s.name for s in mt5.symbols_get() or ()))
            return
        spec = mt5.symbol_info(args.symbol)
        if spec is None or not mt5.symbol_select(args.symbol, True):
            raise ValueError("Exact symbol unavailable")
        fields = dict(
            symbol=spec.name,
            calc_mode="CFDLEVERAGE"
            if spec.trade_calc_mode == getattr(mt5, "SYMBOL_CALC_MODE_CFDLEVERAGE", 4)
            else "CFD"
            if spec.trade_calc_mode == getattr(mt5, "SYMBOL_CALC_MODE_CFD", 2)
            else str(spec.trade_calc_mode),
            chart_mode=spec.chart_mode,
            profit_currency=spec.currency_profit,
            margin_currency=spec.currency_margin,
            point=spec.point,
            contract_size=spec.trade_contract_size,
            volume_min=spec.volume_min,
            volume_max=spec.volume_max,
            volume_step=spec.volume_step,
            volume_limit=getattr(spec, "volume_limit", None),
            digits=spec.digits,
            tick_size=spec.trade_tick_size,
            currency_base=getattr(spec, "currency_base", None),
            margin_initial=getattr(spec, "margin_initial", None),
            margin_maintenance=getattr(spec, "margin_maintenance", None),
            tick_value_profit=getattr(spec, "trade_tick_value_profit", None),
            tick_value_loss=getattr(spec, "trade_tick_value_loss", None),
            swap_mode=getattr(spec, "swap_mode", None),
            swap_long=getattr(spec, "swap_long", None),
            swap_short=getattr(spec, "swap_short", None),
            swap_triple_day=getattr(spec, "swap_rollover3days", None),
            captured_at=datetime.now(UTC).isoformat(),
        )
        if args.command == "export-spec":
            print(json.dumps(fields))
            return
        import duckdb

        seconds = dict(M1=60, M5=300, M15=900, M30=1800, H1=3600, H4=14400, D1=86400)[
            args.timeframe
        ]
        start, end = (datetime.fromisoformat(value) for value in (args.start, args.end))
        if (
            start.tzinfo is None
            or end.tzinfo is None
            or start >= end
            or end > datetime.now(UTC)
        ):
            raise ValueError("Provide valid timezone-aware historical bounds")
        start, end = start.astimezone(UTC), end.astimezone(UTC)
        if (end - start).total_seconds() / seconds > 2_000_000:
            raise ValueError("Export exceeds row limit")
        destination = Path(args.output)
        if destination.exists():
            raise ValueError("Export destination exists")
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
            stage = Path(temp) / "snapshot"
            stage.mkdir()
            with duckdb.connect(config={"threads": 1, "memory_limit": "256MB"}) as db:
                db.execute(
                    "CREATE TABLE bars(time BIGINT, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, tick_volume BIGINT, spread BIGINT, real_volume BIGINT)"
                )
                cursor = start
                while cursor < end:
                    upper = min(cursor + timedelta(days=7), end)
                    for attempt in range(3):
                        rates = mt5.copy_rates_range(
                            args.symbol,
                            getattr(mt5, "TIMEFRAME_" + args.timeframe),
                            cursor,
                            upper,
                        )
                        if rates is not None:
                            break
                        time.sleep(0.5 * (attempt + 1))
                    if rates is None:
                        raise ValueError("History fetch failed")
                    rows = [
                        tuple(row.tolist())
                        for row in rates
                        if cursor.timestamp() <= row["time"] < upper.timestamp()
                        and row["time"] + seconds <= end.timestamp()
                    ]
                    if rows:
                        db.executemany(
                            "INSERT INTO bars VALUES (?, ?, ?, ?, ?, ?, ?, ?)", rows
                        )
                    cursor = upper
                if not db.execute("SELECT count(*) FROM bars").fetchone()[0]:
                    raise ValueError("No historical bars available")
                db.execute(
                    "COPY (SELECT * FROM bars ORDER BY time) TO ? (FORMAT PARQUET)",
                    [str(stage / "bars.parquet")],
                )
            with (stage / "bars.parquet").open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            manifest = dict(
                schema_version=1,
                dataset_id=str(uuid4()),
                source="mt5",
                broker=getattr(args,"broker","XM"),
                server_alias=args.server_alias,
                timeframe=args.timeframe,
                start=int(start.timestamp()),
                end=int(end.timestamp()),
                spec=fields,
                sha256=digest,
                library_version=mt5.__version__,
                terminal_build=terminal.build,
                max_bars=getattr(terminal, "maxbars", None),
                exported_at_utc=datetime.now(UTC).isoformat(),
            )
            (stage / "manifest.json").write_text(json.dumps(manifest))
            stage.rename(destination)
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "command", choices=["doctor", "symbols", "export-spec", "export-bars"]
    )
    parser.add_argument("--terminal")
    parser.add_argument("--symbol")
    parser.add_argument("--timeframe", default="M15")
    parser.add_argument("--start")
    parser.add_argument("--end")
    parser.add_argument("--output")
    parser.add_argument("--server-alias", default="XM")
    parser.add_argument("--broker", default="XM")
    args = parser.parse_args()
    try:
        if sys.platform != "win32":
            raise ValueError("Native Windows MT5 terminal required")
        import MetaTrader5 as mt5

        collect(mt5, args)
    except Exception:
        sys.exit(
            "MT5 operation failed; verify Windows package, terminal identity, symbol and historical bounds"
        )
