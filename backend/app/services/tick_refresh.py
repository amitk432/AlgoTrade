"""Refresh the local archive from Delta Trade Data exports."""

import json
import re
import shutil
from collections import defaultdict
from ipaddress import ip_address
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit
from zipfile import BadZipFile, ZipFile
from zlib import crc32

import duckdb
import httpx

from app.services.option_ticks import archive_directory
from app.services.tick_import import convert

PORTAL = "https://api.india.delta.exchange/v2/trades_history"
CSV_NAME = re.compile(r"BTC_\d{4}-\d{2}(?:-\d{2})?\.csv")
ZIP_NAME = re.compile(r"options-trades-.*BTC-\d{4}-\d{2}(?:-\d{2})?\.csv\.zip")
CSV_HEADER = b"product_symbol,price,size,timestamp,buyer_role"


def inputs(root=None):
    directory = archive_directory(root)
    return directory.parent / "Options", directory / "inbox"


def fingerprint(files, root):
    return {
        str(path.relative_to(root)): f"{stat.st_size}:{stat.st_mtime_ns}"
        for path in files
        if (stat := path.stat())
    }


def update_json(path, value):
    staged = path.with_suffix(".tmp")
    staged.write_text(json.dumps(value))
    staged.replace(path)


def file_crc(path):
    value = 0
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            value = crc32(chunk, value)
    return value


def ingest_export(path, updates, originals):
    """Unpack a single Delta CSV and skip byte-identical monthly snapshots."""
    if path.suffix == ".csv":
        crc = file_crc(path)
        name = path.name
        if any(
            old.stat().st_size == path.stat().st_size and file_crc(old) == crc
            for old in originals.get(name, ())
        ):
            return
        target = updates / f"{crc:08x}" / name
        if not target.exists():
            with path.open("rb") as incoming:
                store_csv(incoming, target)
        return
    with ZipFile(path) as archive:
        members = [m for m in archive.infolist() if not m.is_dir()]
        if len(members) != 1 or not CSV_NAME.fullmatch(members[0].filename):
            raise ValueError("The exchange archive must contain one BTC trade CSV.")
        member = members[0]
        name = member.filename
        if any(
            old.stat().st_size == member.file_size and file_crc(old) == member.CRC
            for old in originals.get(name, ())
        ):
            return
        target = updates / f"{member.CRC:08x}" / name
        if not target.exists():
            with archive.open(member) as incoming:
                store_csv(incoming, target)


def store_csv(incoming, target):
    first = incoming.readline(2048)
    if first.strip() != CSV_HEADER:
        raise ValueError("The download has an unexpected trade CSV header.")
    if shutil.disk_usage(target.parent.parent).free < 2 * 1024**3:
        raise ValueError("Less than 2 GiB free to save the downloaded trade files.")
    target.parent.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=target.parent, delete=False) as output:
        staged = Path(output.name)
        try:
            output.write(first)
            shutil.copyfileobj(incoming, output)
            output.flush()
            staged.replace(target)
        finally:
            staged.unlink(missing_ok=True)


def archive_records(client, suffix, **parameters):
    response = client.get(PORTAL + suffix, params=parameters)
    if response.status_code == 404 and suffix in {"/files/daily", "/files/monthly"}:
        return []
    response.raise_for_status()
    data = response.json()
    result = data.get("result")
    if suffix == "/files/monthly" and isinstance(result, dict):
        result = result.get("india", [])
    if not data.get("success") or not isinstance(result, list):
        raise ValueError("Delta returned an unexpected file listing.")
    return result


def fetch_exports(days, cache, authorization, api_auth=None):
    downloads = cache / "downloads"
    downloads.mkdir(exist_ok=True)
    indexes = defaultdict(list)
    for day in sorted(days):
        indexes[(day.year, day.month)].append(day)
    headers = {"Authorization": authorization} if authorization else {}
    with httpx.Client(headers=headers, auth=api_auth, timeout=25) as portal:
        years = {}
        for year, month in sorted(indexes, reverse=True):
            requested = indexes[year, month]
            daily = archive_records(
                portal,
                "/files/daily",
                contract_type="options",
                symbol="BTC",
                year=year,
                month=f"{month:02d}",
            )
            by_date = {
                match.group(): record
                for record in daily
                if (
                    match := re.search(
                        r"\d{4}-\d{2}-\d{2}", record.get("file_name", "")
                    )
                )
            }
            relevant = [by_date.get(day.isoformat()) for day in requested]
            if any(record is None for record in relevant):
                if year not in years:
                    years[year] = archive_records(
                        portal,
                        "/files/monthly",
                        contract_type="options",
                        symbol="BTC",
                        year=year,
                    )
                monthly = next(
                    (
                        row
                        for row in years[year]
                        if f"{year}-{month:02d}.csv" in row.get("file_name", "")
                    ),
                    None,
                )
                relevant.append(monthly)
            files = {
                row["file_name"]: row for row in relevant if row and "file_name" in row
            }
            for key, file in files.items():
                name = Path(key).name
                if not ZIP_NAME.fullmatch(name):
                    continue
                # Last modified and sizes are stable across refreshed signed URLs.
                stamp = [file.get("last_modified"), file.get("size")]
                path = downloads / name
                sidecar = path.with_suffix(".json")
                if (
                    path.exists()
                    and sidecar.exists()
                    and json.loads(sidecar.read_text()) == stamp
                    and any(stamp)
                ):
                    continue
                location = archive_records(portal, "", key=key)[0]["url"]
                save_download(location, path)
                update_json(sidecar, stamp)


def save_download(location, destination):
    parts = urlsplit(location)
    if (
        parts.scheme != "https"
        or parts.hostname != "s3.ap-northeast-1.amazonaws.com"
        or not parts.path.startswith("/prod-ind-trade-history-new/")
    ):
        raise ValueError("Unexpected host for the Delta trade archive.")
    with NamedTemporaryFile(dir=destination.parent, delete=False) as output:
        staged = Path(output.name)
        try:
            # The presigned URL has its own credentials. Keep the Delta authorization on the listing calls.
            with httpx.stream("GET", location, timeout=60) as response:
                response.raise_for_status()
                for chunk in response.iter_bytes():
                    output.write(chunk)
            output.flush()
            with ZipFile(staged) as archive:
                if not archive.namelist():
                    raise ValueError("The download contained no trade files.")
            staged.replace(destination)
        finally:
            staged.unlink(missing_ok=True)


def archive_access_note(response, authorization):
    try:
        error = response.json().get("error")
        if isinstance(error, dict) and error.get("code") == "ip_not_whitelisted_for_api_key":
            client_ip = ip_address(error["context"]["client_ip"])
            return f"Whitelist {client_ip} on the saved Delta India API key."
    except (KeyError, TypeError, ValueError, AttributeError):
        pass
    if authorization:
        return "Delta rejected the Trade Data authorization. Update DELTA_HISTORY_AUTHORIZATION."
    return (
        "Delta's historical export endpoint rejected API-key access. "
        "Set DELTA_HISTORY_AUTHORIZATION to a Delta Trade Data authorization header."
    )


def synchronize(cache, missing=(), authorization="", *, root=None, api_auth=None):
    source, inbox = inputs(root)
    updates = cache / "updates"
    updates.mkdir(exist_ok=True)
    raw = list(source.rglob("BTC_*.csv"))
    originals = defaultdict(list)
    for path in raw:
        originals[path.name].append(path)
    incoming = [
        path
        for path in inbox.glob("*")
        if path.is_file()
        and (CSV_NAME.fullmatch(path.name) or ZIP_NAME.fullmatch(path.name))
    ]
    note = ""
    if missing and (authorization or api_auth):
        try:
            fetch_exports(missing, cache, authorization, api_auth)
        except httpx.HTTPStatusError as error:
            if error.response.status_code in (401, 403):
                note = archive_access_note(error.response, authorization)
            else:
                note = "Delta Trade Data could not supply the needed exports."
        except (httpx.HTTPError, OSError, ValueError, KeyError, IndexError, BadZipFile):
            note = "Delta Trade Data could not supply all the needed exports. Check the trade-history authorization."
    elif missing:
        note = "Connect Delta Trade Data authorization or place the exchange CSV/ZIP exports in options-data/inbox."
    incoming.extend((cache / "downloads").glob("*.zip"))
    index = cache / "processed.json"
    processed = json.loads(index.read_text()) if index.exists() else {}
    for path in incoming:
        tag = f"{path.stat().st_size}:{path.stat().st_mtime_ns}"
        if processed.get(str(path)) != tag:
            try:
                ingest_export(path, updates, originals)
            except (OSError, ValueError, BadZipFile):
                note = f"Could not import trade export {path.name}."
                continue
            processed[str(path)] = tag
    update_json(index, processed)
    extra = sorted(updates.rglob("BTC_*.csv"))
    inventory = {
        "source": fingerprint(raw, source),
        "updates": fingerprint(extra, updates),
    }
    manifest = cache / "sources.json"
    cached = cache / "trades.duckdb"
    base = archive_directory(root) / "trades.duckdb"
    previous = json.loads(manifest.read_text()) if manifest.exists() else None
    if raw or extra:
        baseline_changed = not base.exists() or any(
            path.stat().st_mtime_ns > base.stat().st_mtime_ns for path in raw
        )
        needs_refresh = (inventory != previous) and (
            bool(extra) or baseline_changed or cached.exists() or previous is not None
        )
        if needs_refresh:
            try:
                base_db = base if (not raw and base.exists()) else None
                convert(source, cached, extra, base_db=base_db)
            except (ValueError, OSError, duckdb.Error):
                return "The archive refresh failed validation. The previous archive is still available."
        update_json(manifest, inventory)
    return note
