# Monitoring and alerting

**Status: the app records this data. No server collects it or sends alerts yet.**

## What is available

| Source | Use |
| --- | --- |
| `GET /api/health` | Process is up. Caddy uses this |
| `GET /api/ready` | Database also answers within 3 s |
| `GET /api/metrics` (operator token) | p50, p95 and p99 by route, plus database query time |
| `GET /metrics` on the backend container | The same data for Prometheus. Not reachable from the internet |
| JSON logs | `request_id`, `route`, `status`, `duration_ms`, `db_queries`, `db_ms`, `trace_id` |

Percentiles are estimated from histogram buckets and reset when the API restarts. Every response carries `X-Request-ID`; search the logs for it to find that request.

```sh
curl -s -H "Authorization: Bearer $API_TOKEN" https://algo.amitkumartech.in/api/metrics
docker compose logs backend | grep '"request_id": "<id>"'
```

## Starting targets

These are proposals. Adjust them after a week of real data.

| Target | Value |
| --- | --- |
| Availability of `/api/ready` | 99.5% a month |
| p95 of read routes that do not call Delta | Under 500 ms |
| 5xx responses | Under 1% |

## Alert rules for Prometheus

```yaml
groups:
  - name: algo-trading
    rules:
      - alert: ApiErrors
        expr: sum(rate(http_request_duration_seconds_count{status="5xx"}[5m])) / sum(rate(http_request_duration_seconds_count[5m])) > 0.05
        for: 5m
      - alert: SlowReads
        expr: histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket{method="GET"}[10m]))) > 2
        for: 10m
      - alert: SlowDatabase
        expr: histogram_quantile(0.95, sum by (le) (rate(db_query_duration_seconds_bucket[10m]))) > 0.5
        for: 10m
```

## Smallest useful setup

Use an external uptime monitor on `/api/ready` and the backup ping. The uptime check must use GET, for example a keyword check for `"ready"`: the endpoint answers HEAD with 405. Neither needs anything on the VM. Run Prometheus or an OpenTelemetry collector on another machine, never on the 1 GB trading host.
