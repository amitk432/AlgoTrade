"""Produce a static summary from Locust's aggregate metrics."""
import argparse
import csv
import json
from math import isfinite
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--metrics", type=Path, required=True)
    parser.add_argument("--summary", type=Path, required=True)
    args = parser.parse_args()
    with args.metrics.open(newline="") as file:
        record = next(row for row in csv.DictReader(file) if row["Name"] == "Aggregated")
    metrics = {
        label: float(record[column])
        for label, column in {
            "request_count": "Request Count", "failure_count": "Failure Count", "requests_per_second": "Requests/s",
            "average_ms": "Average Response Time", "p50_ms": "50%", "p95_ms": "95%", "p99_ms": "99%",
        }.items()
    }
    if any(value < 0 or not isfinite(value) for value in metrics.values()) or metrics["request_count"] == 0:
        raise ValueError("Locust metrics are missing or invalid")
    summary = json.loads(args.summary.read_text())
    summary["performance"] = metrics
    args.summary.write_text(json.dumps(summary, indent=2) + "\n")
    rows = "".join(f'<tr><th scope="row">{key.replace("_", " ")}</th><td>{value:.2f}</td></tr>'
                   for key, value in metrics.items())
    (args.summary.parent / "Performance_Report.html").write_text(
        "<!doctype html><html lang='en'><title>Performance smoke</title><h1>Performance smoke</h1>"
        "<p>Short synthetic workload. Release latency and throughput baselines require an isolated full stack.</p>"
        f"<table>{rows}</table></html>"
    )


if __name__ == "__main__":
    main()
