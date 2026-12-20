"""Native Windows MT5 account connector. Read-only market-data polling over HTTPS.

A local JSON configuration contains per-connection pairing tokens and optional
terminal executable paths. Broker passwords are retrieved only for that token,
kept in memory, and passed directly to the official Python terminal API.
"""

import argparse
import json
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

SECONDS = {
    "M1": 60,
    "M5": 300,
    "M15": 900,
    "M30": 1800,
    "H1": 3600,
    "H4": 14400,
    "D1": 86400,
}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ConnectorClient:
    def __init__(self, url, token):
        parsed = urlsplit(url)
        if (
            parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or parsed.path not in ("", "/")
        ):
            raise ValueError("Use an application origin without credentials or a path")
        if parsed.scheme != "https" and not (
            parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "localhost")
        ):
            raise ValueError("HTTPS is required for remote MT5 connections")
        if not token.startswith("mt5_"):
            raise ValueError("Invalid connector pairing token")
        self.base = url.rstrip("/") + "/api/mt5/agent"
        self.token = token
        self.opener = build_opener(NoRedirect())

    def request(self, path, payload=None):
        request = Request(
            self.base + path,
            method="GET" if payload is None else "POST",
            data=None
            if payload is None
            else json.dumps(payload, allow_nan=False).encode(),
            headers={
                "Authorization": "Bearer " + self.token,
                "Content-Type": "application/json",
            },
        )
        with self.opener.open(request, timeout=30) as response:
            return json.loads(response.read(2 * 1024 * 1024))


def contract_spec(mt5, spec):
    modes = {
        getattr(mt5, "SYMBOL_CALC_MODE_CFDLEVERAGE", 4): "CFDLEVERAGE",
        getattr(mt5, "SYMBOL_CALC_MODE_CFD", 2): "CFD",
    }
    return {
        "symbol": spec.name,
        "calc_mode": modes.get(spec.trade_calc_mode, str(spec.trade_calc_mode)),
        "chart_mode": int(spec.chart_mode),
        "profit_currency": spec.currency_profit,
        "margin_currency": spec.currency_margin,
        "currency_base": getattr(spec, "currency_base", None),
        "point": float(spec.point),
        "tick_size": float(spec.trade_tick_size),
        "contract_size": float(spec.trade_contract_size),
        "volume_min": float(spec.volume_min),
        "volume_max": float(spec.volume_max),
        "volume_step": float(spec.volume_step),
        "volume_limit": float(spec.volume_limit)
        if getattr(spec, "volume_limit", None) is not None
        else None,
        "digits": int(spec.digits),
        "captured_at": datetime.now(UTC).isoformat(),
    }


def synchronize(mt5, client, terminal_path=None, *, allow_live_orders=False):
    config = client.request("/connection")
    try:
        kwargs = {
            "login": int(config["login"]),
            "password": config["password"],
            "server": config["server"],
            "timeout": 15000,
        }
        connected = (
            mt5.initialize(terminal_path, **kwargs)
            if terminal_path
            else mt5.initialize(**kwargs)
        )
        if not connected:
            client.request("/error", {"code": "terminal_unavailable"})
            return False
        account, terminal = mt5.account_info(), mt5.terminal_info()
        if (
            not account
            or not terminal
            or not terminal.connected
            or int(account.login) != int(config["login"])
            or account.server != config["server"]
        ):
            client.request("/error", {"code": "identity_mismatch"})
            return False
        if not config["jobs"]:
            # Sign-in can be verified before any instruments are selected.
            client.request("/connected", {})
            return True
        timeframe = config["timeframe"]
        seconds = SECONDS[timeframe]
        succeeded = False
        for job in config["jobs"]:
            symbol, start, end = job["symbol"], job["start"], job["end"]
            spec = mt5.symbol_info(symbol)
            if (
                spec is None
                or spec.name != symbol
                or not mt5.symbol_select(symbol, True)
            ):
                client.request("/error", {"code": "symbol_unavailable"})
                continue
            report = {
                "symbol": symbol,
                "timeframe": timeframe,
                "spec": contract_spec(mt5, spec),
                "bars": [],
            }
            tick = mt5.symbol_info_tick(symbol)
            if tick and tick.bid > 0 and tick.ask >= tick.bid and tick.time_msc > 0:
                report["quote"] = {
                    "time_msc": int(tick.time_msc),
                    "bid": float(tick.bid),
                    "ask": float(tick.ask),
                }
            if end > start:
                for attempt in range(2):
                    rates = mt5.copy_rates_range(
                        symbol,
                        getattr(mt5, "TIMEFRAME_" + timeframe),
                        datetime.fromtimestamp(start, UTC),
                        datetime.fromtimestamp(end, UTC),
                    )
                    if rates is not None:
                        break
                    time.sleep(0.5 * (attempt + 1))
                if rates is None:
                    report["history_error"] = True
                else:
                    report.update(start=start, end=end)
                    report["bars"] = [
                        {
                            "time": int(bar["time"]),
                            "open": float(bar["open"]),
                            "high": float(bar["high"]),
                            "low": float(bar["low"]),
                            "close": float(bar["close"]),
                            "tick_volume": int(bar["tick_volume"]),
                            "spread": int(bar["spread"]),
                            "real_volume": int(bar["real_volume"]),
                        }
                        for bar in rates
                        if start <= int(bar["time"])
                        and int(bar["time"]) + seconds <= end
                    ]
            client.request("/report", report)
            succeeded = True
        if allow_live_orders:
            from live_execution import synchronize_trading

            synchronize_trading(
                mt5,
                client,
                allow_live_orders=True,
                expected_login=int(config["login"]),
                expected_server=config["server"],
            )
        return succeeded
    finally:
        # No terminal credentials or account data are printed or written to disk here.
        config.pop("password", None)
        mt5.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--interval", type=float, default=15)
    parser.add_argument("--once", action="store_true")
    args = parser.parse_args()
    if sys.platform != "win32":
        raise SystemExit("Native Windows MT5 terminal required")
    if not 5 <= args.interval <= 300:
        raise SystemExit("Connector interval must be 5–300 seconds")
    import MetaTrader5 as mt5

    configs = json.loads(args.config.read_text())
    if not isinstance(configs, list) or not 1 <= len(configs) <= 16:
        raise SystemExit("Configure 1–16 connector profiles")
    clients = [
        (
            ConnectorClient(item["url"], item["token"]),
            item.get("terminal_path"),
            item.get("allow_live_orders", False) is True,
        )
        for item in configs
    ]
    while True:
        all_ok = True
        for client, terminal, allow_live_orders in clients:
            try:
                succeeded = synchronize(
                    mt5, client, terminal, allow_live_orders=allow_live_orders
                )
                print(
                    "MT5 market sync completed"
                    if succeeded
                    else "MT5 connection requires attention",
                    flush=True,
                )
                all_ok &= succeeded
            except (HTTPError, URLError, ValueError, KeyError, TimeoutError, OSError):
                print(
                    "MT5 sync unavailable; verify connector pairing, terminal and endpoint",
                    flush=True,
                )
                all_ok = False
        if args.once:
            return 0 if all_ok else 1
        time.sleep(args.interval)


if __name__ == "__main__":
    sys.exit(main())
