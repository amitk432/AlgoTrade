"""Record deployment evidence separately from anonymous readiness."""
import json
import os
import sys
from pathlib import Path

from aggregate_results import aggregate, write_outputs


def main():
    output = Path(sys.argv[1])
    attempted = os.getenv("ATTEMPTED") == "true"
    deploy = os.getenv("DEPLOY_RESULT", "unknown")
    preflight = os.getenv("PREFLIGHT_RESULT", "unknown")
    raw = output / "deployment-health.json"
    health = json.loads(raw.read_text()) if raw.is_file() else {}
    readiness = "passed" if health == {"/": True, "/api/health": True} else "failed" if health else "unavailable"
    summary, _ = aggregate({}, [], {"mandatory_suites": [], "minimum_pass_percent": 100, "maximum_flaky_percent_exclusive": 2})
    decision = "INCOMPLETE"
    if readiness == "failed" or (attempted and (deploy == "failure" or preflight == "failure")):
        decision = "NO-GO"
    elif readiness == "passed" and (not attempted or (deploy == "success" and preflight == "success")):
        decision = "GO"
    summary.update(
        environment="production",
        deployment_status=(deploy if deploy != "skipped" else "blocked by preflight") if attempted else "readiness only",
        deployment_id=os.getenv("DEPLOYMENT_ID", ""),
        decision=decision,
        sources={"preflight": {"state": preflight}, "public readiness": {"state": readiness}},
        findings=[f"Preflight {preflight}, public readiness {readiness}."],
    )
    if health:
        passed = sum(value is True for value in health.values())
        summary["counts"].update(passed=passed, failed=len(health) - passed)
        summary.update(executed=len(health), pass_percent=100 * passed / len(health), execution_percent=100)
    write_outputs(output, summary, [])


if __name__ == "__main__":
    main()
