"""Prepare completion evidence without processing pull-request artifacts."""
import csv
import json
import os
from html import escape
from pathlib import Path
from shutil import copyfile

from aggregate_results import aggregate, safe_cell, write_outputs

DEPLOYMENT = "Production Deployment Gate (Read-Only Verify)"
COPYABLE = (
    "Test_Execution_Results.csv",
    "Financial_Validation_Report.html",
    "Deployment_Validation_Report.html",
    "Security_Audit_Summary.html",
    "Backtest_Matrix_Summary.html",
    "Performance_Report.html",
    "JUnit_Results.zip",
)


def read_json(path, limit):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        return None
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def read_jobs(path):
    pages = read_json(path, 2_000_000)
    if not isinstance(pages, list):
        return []
    return [
        (str(job.get("name", ""))[:180], str(job.get("conclusion") or job.get("status"))[:30])
        for page in pages for job in page.get("jobs", [])
    ]


def main():
    workflow = os.environ["QA_PARENT_NAME"]
    os.environ["QA_ENV"] = "production" if workflow == DEPLOYMENT else "ci"
    config = {"mandatory_suites": [], "minimum_pass_percent": 100, "maximum_flaky_percent_exclusive": 2}
    summary, _ = aggregate({}, [], config)
    summary["workflow"] = workflow
    source = Path("parent-evidence")
    output = Path("completion")
    parent = read_json(source / "summary.json", 256_000)
    protected_evidence = isinstance(parent, dict) and all(
        parent.get(key) == summary[key] for key in ("sha", "run_id", "run_attempt")
    )
    if protected_evidence:
        for key in ("decision", "deployment_status", "deployment_id", "counts", "executed",
                    "pass_percent", "execution_percent", "sources", "findings", "grouped", "missing_required",
                    "pages_url", "branch"):
            if key in parent:
                summary[key] = parent[key]
    if os.getenv("QA_REPORT_PAGES_URL"):
        summary["pages_url"] = os.getenv("QA_REPORT_PAGES_URL", "").strip()

    conclusion = os.environ["QA_PARENT_CONCLUSION"]
    summary["sources"]["parent workflow"] = {"state": conclusion}
    if conclusion in {"failure", "timed_out", "action_required"}:
        summary["decision"] = "NO-GO"
    elif conclusion != "success":
        summary["decision"] = "INCOMPLETE"
    if not protected_evidence:
        summary["findings"].append("GitHub job outcomes are available. Case-level evidence for email was unavailable.")
    jobs = read_jobs(Path("parent-jobs.json"))
    summary["sources"].update({f"Job · {name}": {"state": state} for name, state in jobs})
    write_outputs(output, summary, [])
    if protected_evidence:
        for name in COPYABLE:
            file = source / name
            if file.is_file() and not file.is_symlink() and file.stat().st_size <= 10 * 1024 * 1024:
                copyfile(file, output / name)
        sec_json = source / "security" / "security-summary.json"
        if sec_json.is_file() and not sec_json.is_symlink() and sec_json.stat().st_size <= 256_000:
            copyfile(sec_json, output / "security-summary.json")
    if jobs:
        if not protected_evidence:
            (output / "Test_Execution_Results.csv").unlink(missing_ok=True)
        with (output / "Workflow_Job_Results.csv").open("w", newline="") as stream:
            csv.writer(stream).writerows([("GitHub job", "Outcome"), *([safe_cell(field) for field in row] for row in jobs)])
        rows = "".join(f"<tr><td>{escape(name)}</td><td>{escape(state)}</td></tr>" for name, state in jobs)
        (output / "Detailed_QA_Report.html").write_text(
            f"<!doctype html><html lang='en'><meta charset='utf-8'><title>Delta Research QA</title>"
            f"<h1>{escape(workflow)}</h1><p>Run {escape(summary['run_id'])} · "
            f"Attempt {escape(summary['run_attempt'])} · {escape(conclusion)}</p>"
            f"<table><thead><tr><th>GitHub job</th><th>Outcome</th></tr></thead><tbody>{rows}</tbody></table></html>"
        )


if __name__ == "__main__":
    main()
