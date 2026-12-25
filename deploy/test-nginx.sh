#!/usr/bin/env bash
# Check compression, caching, security headers and rate limits against the real nginx image.
# Usage: deploy/test-nginx.sh <frontend-image>
set -euo pipefail
image=${1:?Frontend image}
net="nginx-test-$$"
trap 'docker rm -f "$net-web" "$net-api" >/dev/null 2>&1 || true; docker network rm "$net" >/dev/null 2>&1 || true' EXIT
docker network create "$net" >/dev/null
docker run -d --name "$net-api" --network "$net" --network-alias backend python:3.12-slim python -c '
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        body = json.dumps({"rows": ["x" * 40] * 200}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body))); self.end_headers(); self.wfile.write(body)
    do_POST = do_GET
    def log_message(self, *a): pass
ThreadingHTTPServer(("", 8000), H).serve_forever()' >/dev/null
docker run -d --name "$net-web" --network "$net" -p 127.0.0.1::8080 "$image" >/dev/null
docker exec "$net-web" nginx -t
base="http://$(docker port "$net-web" 8080/tcp | head -1)"
for _ in $(seq 30); do curl -fs -o /dev/null "$base/api/algos" && break; sleep 1; done

headers() { curl -s -o /dev/null -D - "$@" | tr -d '\r'; }
want() { grep -qiE "$2" <<<"$1" || { printf 'MISSING %s in:\n%s\n' "$2" "$1" >&2; exit 1; }; }
reject() { ! grep -qiE "$2" <<<"$1" || { printf 'UNEXPECTED %s in:\n%s\n' "$2" "$1" >&2; exit 1; }; }

page=$(headers "$base/algo-trade")
for h in '^content-security-policy: default-src' '^strict-transport-security:' '^x-content-type-options: nosniff' '^x-frame-options: DENY' \
  '^referrer-policy:' '^cache-control: no-cache' '^content-type: text/html'; do want "$page" "$h"; done
for kind in js:text/javascript css:text/css; do
  asset=$(docker exec "$net-web" sh -c "ls /usr/share/nginx/html/assets/index-*.${kind%%:*}" | head -1 | xargs basename)
  url="$base/assets/$asset"
  br=$(headers -H 'Accept-Encoding: gzip, br' "$url"); gz=$(headers -H 'Accept-Encoding: gzip' "$url"); raw=$(headers "$url")
  want "$br" '^content-encoding: br$'; reject "$br" '^content-encoding: gzip'
  want "$gz" '^content-encoding: gzip$'; reject "$raw" '^content-encoding'
  for r in "$br" "$gz" "$raw"; do want "$r" "^content-type: ${kind#*:}"; want "$r" '^vary: accept-encoding'; want "$r" 'immutable'; done
  curl -s -H 'Accept-Encoding: gzip' "$url" | gunzip | cmp - <(curl -s "$url")
done
want "$(headers "$base/assets/missing.js")" '^HTTP/1.1 404'
api=$(headers -H 'Accept-Encoding: gzip, br' "$base/api/algos")
want "$api" '^content-encoding: gzip'; want "$api" '^cache-control: no-store'; want "$api" '^x-content-type-options'
reject "$(headers -X POST -H 'Accept-Encoding: gzip' "$base/api/auth/login")" '^content-encoding'

codes() { for _ in $(seq "$1"); do curl -s -o /dev/null -w '%{http_code}\n' -X POST "$2"; done; }
grep -q 429 <<<"$(codes 12 "$base/api/auth/login")"
limited=$(headers -X POST "$base/api/auth/login"); want "$limited" '^HTTP/1.1 429'; want "$limited" '^retry-after: 6'
grep -q 429 <<<"$(codes 12 "$base/api/ai/advise")"
! grep -q 429 <<<"$(codes 200 "$base/api/portfolio/positions/close")"
echo "nginx checks passed"
