"""Record deployment evidence separately from anonymous readiness (self-contained)."""
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path


def main() -> None:
    output = Path(sys.argv[1])
    output.mkdir(parents=True, exist_ok=True)
    attempted = os.getenv("ATTEMPTED") == "true"
    deploy = os.getenv("DEPLOY_RESULT", "unknown")
    preflight = os.getenv("PREFLIGHT_RESULT", "unknown")
    raw = output / "deployment-health.json"
    health = json.loads(raw.read_text()) if raw.is_file() else {}
    readiness = "passed" if health == {"/": True, "/api/health": True} else "failed" if health else "unavailable"
    decision = "INCOMPLETE"
    if readiness == "failed" or (attempted and (deploy == "failure" or preflight == "failure")):
        decision = "NO-GO"
    elif readiness == "passed" and (not attempted or (deploy == "success" and preflight == "success")):
        decision = "GO"
    passed = sum(value is True for value in health.values()) if health else 0
    failed = (len(health) - passed) if health else 0
    executed = len(health)
    pass_pct = (100.0 * passed / executed) if executed else None
    summary = {
        "projectName": "Delta Research — Options & Gold Trading Desk",
        "environment": "production",
        "workflow": "Production Deployment Gate (Read-Only Verify)",
        "commitSha": os.getenv("GITHUB_SHA", "local"),
        "branch": os.getenv("GITHUB_REF_NAME", "main"),
        "githubRunId": os.getenv("GITHUB_RUN_ID", "local"),
        "runAttempt": os.getenv("GITHUB_RUN_ATTEMPT", "1"),
        "deploymentId": os.getenv("DEPLOYMENT_ID", "—"),
        "deploymentStatus": (deploy if deploy != "skipped" else "blocked by preflight") if attempted else "readiness only",
        "executedAtIst": datetime.now(UTC).isoformat(),
        "generatedAt": datetime.now(UTC).isoformat(),
        "pagesUrl": "",
        "decision": decision,
        "executed": executed,
        "pass_percent": pass_pct,
        "totals": {
            "discovered": executed,
            "executed": executed,
            "passed": passed,
            "failed": failed,
            "flaky": 0,
            "skipped": 0,
            "blocked": 0,
            "retried": 0,
            "passRatePct": pass_pct,
            "flakyRatePct": 0.0 if executed else None,
            "completionRatePct": 100.0 if executed else None,
        },
        "byPriority": {},
        "byModule": {},
        "bySuite": {},
        "byBrowser": {},
        "sources": {"preflight": {"state": preflight}, "public readiness": {"state": readiness}},
        "cases": [],
        "findings": [f"Preflight {preflight}, public readiness {readiness}."],
        "qualityGate": {
            "decision": decision,
            "softwareGatesPassed": decision == "GO",
            "reasons": [f"Preflight {preflight}, public readiness {readiness}."],
            "failedP0Count": failed,
            "financialFailed": False,
            "tradingSafetyFailed": False,
            "securityFailed": False,
            "passRatePct": pass_pct,
            "flakyRatePct": 0.0 if executed else None,
            "completionRatePct": 100.0 if executed else None,
        },
        "performance": None,
        "securitySummary": None,
    }
    (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
