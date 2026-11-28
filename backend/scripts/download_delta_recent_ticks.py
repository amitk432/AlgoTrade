"""Save recent public BTC option trades as a separate snapshot from the historical archive."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from gzip import open as gzip_open
from json import dump
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx

from app.integrations.delta_exchange.authentication import INDIA_API


def fetch(client, path, **params):
    response = client.get(path, params=params)
    response.raise_for_status()
    data = response.json()
    if not data["success"]:
        raise ValueError("Delta returned an unsuccessful market data response.")
    return data["result"]


def download(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with httpx.Client(
        base_url=INDIA_API,
        timeout=12,
        headers={"User-Agent": "AlgoTrade-Delta-data/1.0"},
    ) as client:
        tickers = fetch(
            client,
            "/v2/tickers",
            contract_types="call_options,put_options",
            underlying_asset_symbols="BTC",
        )
        options = {
            ticker["symbol"]: datetime.strptime(
                ticker["symbol"].rsplit("-", 1)[1], "%d%m%y"
            ).date()
            for ticker in tickers
            if ticker["symbol"].startswith(("C-BTC-", "P-BTC-"))
        }
        expiries = sorted(set(options.values()))[:2]
        if not expiries:
            raise ValueError("Delta returned no listed BTC options.")
        symbols = sorted(
            symbol for symbol, expiry in options.items() if expiry in expiries
        )

        def recent(symbol):
            try:
                result = fetch(client, f"/v2/trades/{symbol}")
                trades = result.get("trades") if isinstance(result, dict) else result
                return symbol, trades if isinstance(trades, list) else None
            except (httpx.HTTPError, ValueError, KeyError):
                return symbol, None

        with ThreadPoolExecutor(max_workers=6) as pool:
            results = dict(pool.map(recent, symbols))

    collected_at = datetime.now(UTC)
    samples = {
        symbol: trades for symbol, trades in results.items() if trades is not None
    }
    count = sum(map(len, samples.values()))
    if not count:
        raise ValueError("Delta returned no recent BTC option trades.")
    newest = max(int(trade["timestamp"]) for trades in samples.values() for trade in trades)
    filename = directory / collected_at.strftime(
        "BTC-delta-recent-%Y%m%dT%H%M%SZ.json.gz"
    )
    with NamedTemporaryFile(dir=directory, delete=False) as output:
        staged = Path(output.name)
    try:
        with gzip_open(staged, "wt") as output:
            dump(
                {
                    "source": "Delta India recent public trades",
                    "complete_historical_coverage": False,
                    "collected_at_utc": collected_at.isoformat(),
                    "expiries": [expiry.isoformat() for expiry in expiries],
                    "failed_symbols": sorted(set(symbols) - samples.keys()),
                    "trades": samples,
                },
                output,
                separators=(",", ":"),
            )
        staged.replace(filename)
    finally:
        staged.unlink(missing_ok=True)
    print(
        f"Saved {count:,} recent ticks across {sum(bool(trades) for trades in samples.values())} contracts to {filename}"
    )
    print(
        f"Newest tick: {datetime.fromtimestamp(newest / 1_000_000, UTC).isoformat()}. Failed requests: {len(symbols) - len(samples)} of {len(symbols)}."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=Path("options-data/recent"))
    download(parser.parse_args().directory)
