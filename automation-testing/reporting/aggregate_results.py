"""Merge explicit runner evidence, preserving missing suites and diagnostic retries."""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import UTC, datetime
from html import escape
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
STATUSES = ("passed", "failed", "skipped", "blocked", "flaky", "not_executed")


def junit(path):
    root = ET.parse(path).getroot()
    if root.tag not in {"testsuite", "testsuites"}:
        raise ValueError("Invalid JUnit root")
    cases = root.findall(".//testcase")
    if not cases:
        raise ValueError("JUnit report contains no cases")
    for suite in root.iter("testsuite"):
        declared = suite.get("tests")
        if declared is not None and int(declared) != len(suite.findall(".//testcase")):
            raise ValueError("JUnit declared count mismatch")
    for item in cases:
        status = "passed"
        for elements, candidate in [
            (("failure", "error"), "failed"), (("skipped",), "skipped"),
            (("flakyFailure", "flakyError"), "flaky"),
        ]:
            if any(item.find(tag) is not None for tag in elements):
                status = candidate
                break
        if item.get("todo") == "true":
            status = "skipped"
        group = item.get("classname", "")
        props = {entry.get("name"): entry.get("value") for entry in item.findall("./properties/property")}
        tags = (props.get("suites") or "").split(",")
        yield {
            "id": f"{group}::{item.attrib['name']}",
            "module": group.rsplit(".", 1)[-1] or "frontend",
            "status": status, "seconds": float(item.get("time", "0")),
            "priority": props.get("priority", ""), "case_id": props.get("case_id", ""),
            "requirement": props.get("requirement", ""), "tags": list(filter(None, tags)),
            "browser": "", "retried": status == "flaky",
            "diagnostic": "See runner output" if status == "failed" else "",
        }


def playwright(path):
    report = json.loads(path.read_text())
    if report["errors"]:
        raise ValueError("Playwright reported runner errors")
    statuses = {"expected": "passed", "unexpected": "failed", "flaky": "flaky", "skipped": "skipped"}
    for suite in walk_suites(report["suites"]):
        for spec in suite.get("specs", []):
            for test in spec["tests"]:
                attempts = test["results"]
                status = statuses[test["status"]]
                if not attempts:
                    status = "not_executed"
                elif attempts[-1]["status"] == "interrupted":
                    status = "blocked"
                elif attempts[-1]["status"] == "skipped":
                    status = "skipped"
                elif attempts[-1]["status"] != "passed" and status == "passed":
                    status = "failed"
                annotations = {entry["type"]: entry.get("description", "") for entry in test.get("annotations", [])}
                tags = spec.get("tags", [])
                scenario = spec["title"]
                yield {
                    "id": f"{test['projectName']}::{spec['file']}::{scenario}",
                    "module": spec["file"].split("/")[0],
                    "status": status, "seconds": sum(result["duration"] for result in attempts) / 1000,
                    "priority": next((tag[1:] for tag in tags if tag in {"@P0", "@P1", "@P2", "@P3"}), ""),
                    "case_id": scenario.split(" | ")[0] if scenario.startswith("TC-") else "",
                    "requirement": annotations.get("requirement", ""), "tags": [tag.lstrip("@") for tag in tags],
                    "browser": test["projectName"], "retried": len(attempts) > 1,
                    "diagnostic": "See restricted browser evidence" if status == "failed" else "",
                }


def walk_suites(suites):
    for suite in suites:
        yield suite
        yield from walk_suites(suite.get("suites", []))


def aggregate(sources, required, config):
    rows = {}
    source_results = {}
    for name, path in sources.items():
        try:
            imported = list((playwright if path.suffix == ".json" else junit)(path))
            if not imported or len({row["id"] for row in imported}) != len(imported):
                raise ValueError("Empty report or duplicate case IDs within one source")
        except (OSError, ValueError, ET.ParseError, KeyError, TypeError) as exc:
            source_results[name] = {"state": "incomplete", "reason": type(exc).__name__}
            continue
        for row in imported:
            framework = "playwright" if path.suffix == ".json" else "node" if name == "frontend" else "pytest"
            identity = (framework, row["id"])
            if identity in rows:
                prior = rows[identity]
                if prior["status"] != row["status"]:
                    prior["status"] = "failed" if "failed" in (prior["status"], row["status"]) else "blocked"
                prior["tags"] = sorted(set(prior["tags"] + row["tags"]))
                prior["sources"].append(name)
            else:
                row["sources"] = [name]
                rows[identity] = row
        source_results[name] = {"state": "available", "counts": dict(Counter(r["status"] for r in imported))}
    records = list(rows.values())
    counts = {status: sum(row["status"] == status for row in records) for status in STATUSES}
    executed = sum(counts[status] for status in ("passed", "failed", "flaky"))
    pass_percent = round(100 * counts["passed"] / executed, 2) if executed else None
    flaky_percent = round(100 * counts["flaky"] / executed, 2) if executed else None
    missing = [name for name in required if source_results.get(name, {}).get("state") != "available"]
    mandatory_failures = [
        name for name, result in source_results.items()
        if name in config["mandatory_suites"] and result.get("state") == "available"
        and any(status != "passed" for status in result["counts"])
    ]
    findings = []
    if counts["failed"] or mandatory_failures:
        findings.append("Failed tests or mandatory suite cases")
    if pass_percent is not None and pass_percent < config["minimum_pass_percent"]:
        findings.append("Pass percentage below threshold")
    if flaky_percent is not None and flaky_percent >= config["maximum_flaky_percent_exclusive"]:
        findings.append("Flaky percentage at or above threshold")
    incomplete = bool(
        missing or not executed or counts["blocked"] or counts["not_executed"]
        or any(result["state"] == "incomplete" for result in source_results.values())
    )
    grouped = {}
    for field in ("module", "tags", "priority", "browser"):
        groups = defaultdict(Counter)
        for row in records:
            values = row[field] if field == "tags" else [row[field]]
            for value in set(values):
                if value:
                    groups[value][row["status"]] += 1
        grouped[field] = dict(groups)
    return {
        "project": "Delta Research", "environment": os.getenv("QA_ENV", "local"),
        "sha": os.getenv("QA_COMMIT_SHA", os.getenv("GITHUB_SHA", "")),
        "branch": os.getenv("QA_BRANCH", os.getenv("GITHUB_REF_NAME", "")),
        "deployment_id": os.getenv("QA_DEPLOYMENT_ID", ""),
        "deployment_status": os.getenv("QA_DEPLOYMENT_STATUS", "not attempted"),
        "run_id": os.getenv("QA_RUN_ID", os.getenv("GITHUB_RUN_ID", "local")),
        "run_attempt": os.getenv("QA_RUN_ATTEMPT", os.getenv("GITHUB_RUN_ATTEMPT", "1")),
        "generated_at": datetime.now(UTC).isoformat(),
        "counts": counts, "discovered_in_reports": len(records), "executed": executed,
        "retried": sum(row["retried"] for row in records),
        "pass_percent": pass_percent, "flaky_percent": flaky_percent,
        "execution_percent": round(100 * executed / len(records), 2) if records else None,
        "summed_case_seconds": round(sum(row["seconds"] for row in records), 3),
        "sources": source_results, "missing_required": missing, "grouped": grouped, "findings": findings,
        "decision": "NO-GO" if findings else "INCOMPLETE" if incomplete else "GO",
    }, records


def safe_cell(value):
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@")) else text


def write_outputs(output, summary, records):
    output.mkdir(parents=True, exist_ok=True)
    (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    fields = ("id", "case_id", "requirement", "module", "priority", "browser", "status", "retried", "seconds", "diagnostic")
    with (output / "Test_Execution_Results.csv").open("w", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(fields)
        writer.writerows([safe_cell(row[field]) for field in fields] for row in records)
    allure = output / "allure-results"
    allure.mkdir(exist_ok=True)
    for stale in allure.glob("*-result.json"):
        stale.unlink()
    junit_root = ET.Element("testsuite", name="delta-research", tests=str(len(records)))
    for row in records:
        case = ET.SubElement(junit_root, "testcase", name=row["id"], time=str(row["seconds"]))
        if row["status"] == "failed":
            ET.SubElement(case, "failure", message=row["diagnostic"])
        elif row["status"] != "passed":
            ET.SubElement(case, "skipped", message=row["status"])
        identifier = hashlib.sha256(row["id"].encode()).hexdigest()
        status = {"passed": "passed", "failed": "failed", "flaky": "broken"}.get(row["status"], "skipped")
        result = {
            "uuid": identifier, "historyId": identifier, "name": row["id"], "status": status,
            "statusDetails": {"flaky": row["status"] == "flaky", "message": row["diagnostic"]},
            "labels": [{"name": "suite", "value": row["module"]}],
        }
        (allure / f"{identifier}-result.json").write_text(json.dumps(result))
    if records:
        with ZipFile(output / "JUnit_Results.zip", "w", compression=ZIP_DEFLATED) as archive:
            archive.writestr("sanitized-junit.xml", ET.tostring(junit_root, encoding="utf-8"))
    financial = summary["sources"].get("financial")
    if financial and financial["state"] == "available":
        counts = ", ".join(f"{status}: {count}" for status, count in financial["counts"].items())
        (output / "Financial_Validation_Report.html").write_text(
            "<!doctype html><html lang='en'><title>Financial validation</title>"
            f"<h1>Financial validation</h1><p>{escape(counts)}</p></html>"
        )
    title = f"Delta Research QA · {summary['decision']}"
    rows = "".join(f"<tr><th scope='row'>{escape(key)}</th><td>{value}</td></tr>" for key, value in summary["counts"].items())
    details = "".join(
        f"<li>{escape(name)} · {escape(result['state'])}</li>" for name, result in summary["sources"].items()
    )
    (output / "Test_Execution_Summary.html").write_text(
        f"<!doctype html><html lang='en'><meta charset='utf-8'><title>{title}</title><h1>{title}</h1>"
        f"<p>Pass rate {summary['pass_percent']}%. Passed ÷ (passed + failed + flaky).</p>"
        f"<p>Execution completion among reported cases {summary['execution_percent']}%.</p>"
        f"<table>{rows}</table><h2>Sources</h2><ul>{details}</ul>"
        f"<p>Missing required sources {escape(', '.join(summary['missing_required']) or 'none')}.</p></html>"
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", action="append", default=[], metavar="NAME=PATH")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--profile", choices=("summary", "release"), default="summary")
    parser.add_argument("--enforce", action="store_true")
    args = parser.parse_args()
    config = json.loads((ROOT / "config/quality-gates.json").read_text())
    sources = {}
    for source in args.source:
        name, _, path = source.partition("=")
        if not name or not path or name in sources:
            parser.error("Supply each source exactly once using NAME=PATH")
        sources[name] = Path(path)
    required = config["release_required"] if args.profile == "release" else sources
    result, records = aggregate(sources, required, config)
    write_outputs(args.output, result, records)
    print(f"Quality result {result['decision']} · {result['executed']} executed · {result['counts']['failed']} failed")
    return int(args.enforce and result["decision"] != "GO")


if __name__ == "__main__":
    raise SystemExit(main())
