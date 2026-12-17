"""Bounded, unauthenticated readiness verification of the fixed production origin."""
import argparse
import json
import time
import urllib.error
import urllib.request
from html import escape
from pathlib import Path

ORIGIN = "https://algotradedelta.duckdns.org"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def check(opener, path):
    try:
        with opener.open(ORIGIN + path, timeout=8) as response:
            body = response.read(16384)
            if path == "/api/health":
                return response.status == 200 and json.loads(body) == {"status": "ok"}
            return response.status == 200 and b'id="root"' in body
    except (OSError, ValueError):
        return False


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--attempts", type=int, choices=range(1, 7), default=3)
    args = parser.parse_args()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    results = dict.fromkeys(("/", "/api/health"), False)
    for attempt in range(args.attempts):
        for path, ready in results.items():
            if not ready:
                results[path] = check(opener, path)
        if all(results.values()):
            break
        if attempt + 1 < args.attempts:
            time.sleep(5)
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "deployment-health.json").write_text(json.dumps(results))
    rows = "".join(f"<li>{escape(path)} · {'ready' if ready else 'failed'}</li>" for path, ready in results.items())
    (args.output / "Deployment_Validation_Report.html").write_text(
        f"<!doctype html><html lang='en'><title>Production read-only readiness</title><h1>Production readiness</h1><ul>{rows}</ul></html>"
    )
    print(json.dumps(results))
    return int(not all(results.values()))


if __name__ == "__main__":
    raise SystemExit(main())
