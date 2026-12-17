"""Assemble a static GitHub Pages portal for live CI/CD QA and Allure reports."""
from __future__ import annotations

import argparse
import json
import os
from datetime import UTC, datetime
from html import escape
from pathlib import Path
from shutil import copy2, copytree, rmtree
from string import Template
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

DECISION_STYLE = {
    "GO": ("PASS", "#117456"),
    "NO-GO": ("FAIL", "#a52a3b"),
    "INCOMPLETE": ("PARTIAL", "#965809"),
}
REPORT_FILES = (
    "Test_Execution_Summary.html",
    "Detailed_QA_Report.html",
    "Financial_Validation_Report.html",
    "Performance_Report.html",
    "Security_Audit_Summary.html",
    "Backtest_Matrix_Summary.html",
    "backtest_matrix_summary.html",
    "Test_Execution_Results.csv",
    "Workflow_Job_Results.csv",
    "JUnit_Results.zip",
    "API_ENDPOINT_INVENTORY.html",
    "API_ENDPOINT_INVENTORY.csv",
    "MASTER_TEST_CASE_CATALOG.html",
    "MASTER_TEST_CASE_CATALOG.csv",
    "REQUIREMENTS_TRACEABILITY_MATRIX.html",
    "REQUIREMENTS_TRACEABILITY_MATRIX.csv",
)
CHART_FILES = (
    ("distribution.png", "Overall Test Result Distribution"),
    ("modules.png", "Test Results by Module"),
    ("suites.png", "Test Results by Suite"),
    ("pass-trend.png", "Historical Pass Rate"),
)


def safe_github_repo(value: str) -> str:
    clean = value.strip().strip("/")
    if clean and clean.count("/") == 1 and all(part.isascii() and " " not in part for part in clean.split("/")):
        return clean
    return ""


def trusted_https_url(value: str) -> str:
    url = urlsplit(value.strip())
    if url.scheme == "https" and url.netloc and not url.username and not url.password:
        return value.strip()
    return ""


def _copy_if_file(src: Path, dst: Path) -> bool:
    if src.is_file() and not src.is_symlink():
        dst.parent.mkdir(parents=True, exist_ok=True)
        copy2(src, dst)
        return True
    return False


def _copy_dir(src: Path, dst: Path) -> bool:
    if src.is_dir() and not src.is_symlink():
        if dst.exists():
            rmtree(dst)
        copytree(src, dst, symlinks=False)
        return True
    return False


def _pill(state: str) -> str:
    lower = state.lower()
    cls = "pill-pass" if lower in {"available", "passed", "success", "go"} else "pill-fail" if lower in {"failed", "failure", "no-go", "timed_out"} else "pill-warn"
    return f'<span class="pill {cls}">{escape(state)}</span>'


def _breakdown_table(groups: dict) -> str:
    if not groups:
        return "<p>No breakdown records collected in this run.</p>"
    rows = []
    for name in sorted(groups):
        counts = groups[name]
        passed = int(counts.get("passed", 0))
        failed = int(counts.get("failed", 0))
        other = int(counts.get("skipped", 0)) + int(counts.get("flaky", 0)) + int(counts.get("blocked", 0))
        rows.append(
            f"<tr><td>{escape(name)}</td><td class='num'>{passed}</td><td class='num'>{failed}</td><td class='num'>{other}</td></tr>"
        )
    return (
        "<table><thead><tr><th>Name</th><th class='num'>Passed</th><th class='num'>Failed</th>"
        f"<th class='num'>Other</th></tr></thead><tbody>{''.join(rows)}</tbody></table>"
    )


def _jobs_table(jobs_path: Path | None) -> str:
    if jobs_path is None or not jobs_path.is_file() or jobs_path.is_symlink():
        return "<p>Job metadata is available on the GitHub Actions run page.</p>"
    try:
        pages = json.loads(jobs_path.read_text())
    except (OSError, ValueError):
        return "<p>Job metadata unavailable.</p>"
    rows = []
    if isinstance(pages, list):
        for page in pages:
            for job in page.get("jobs", []):
                name = str(job.get("name", ""))[:180]
                state = str(job.get("conclusion") or job.get("status") or "unknown")[:32]
                rows.append(f"<tr><td>{escape(name)}</td><td>{_pill(state)}</td></tr>")
    if not rows:
        return "<p>No job entries found.</p>"
    return f"<table><thead><tr><th>Job</th><th>Status</th></tr></thead><tbody>{''.join(rows)}</tbody></table>"


def _sources_table(sources: dict) -> str:
    if not sources:
        return "<p>No test sources recorded.</p>"
    rows = []
    for name, meta in sources.items():
        state = str(meta.get("state", "unknown"))
        counts = meta.get("counts", {})
        detail = ", ".join(f"{k}: {v}" for k, v in counts.items()) if counts else "—"
        rows.append(f"<tr><td>{escape(name)}</td><td>{_pill(state)}</td><td>{escape(detail)}</td></tr>")
    return f"<table><thead><tr><th>Source</th><th>State</th><th>Counts</th></tr></thead><tbody>{''.join(rows)}</tbody></table>"


def publish_site(
    summary_path: Path,
    reports_dir: Path,
    output_dir: Path,
    *,
    docs_dir: Path | None = None,
    matrix_dir: Path | None = None,
    jobs_json: Path | None = None,
    repo: str = "",
    run_id: str = "",
    run_attempt: str = "1",
    sha: str = "",
    branch: str = "main",
    pages_url: str = "",
) -> Path:
    """Populate static GitHub Pages output directory and render index.html."""
    summary = json.loads(summary_path.read_text())
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / ".nojekyll").write_text("")

    clean_pages = trusted_https_url(pages_url)
    if clean_pages and "pages_url" not in summary:
        summary["pages_url"] = clean_pages
    if branch and not summary.get("branch"):
        summary["branch"] = branch

    (output_dir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    (output_dir / "latest").mkdir(exist_ok=True)
    (output_dir / "latest" / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")

    has_allure = _copy_dir(reports_dir / "allure-html", output_dir / "allure")
    if not has_allure:
        has_allure = _copy_dir(reports_dir / "allure-report", output_dir / "allure")
    has_playwright = _copy_dir(reports_dir / "playwright-html", output_dir / "playwright")
    _copy_dir(reports_dir / "security", output_dir / "security")

    reports_out = output_dir / "reports"
    reports_out.mkdir(exist_ok=True)
    copied_reports: set[str] = set()
    search_dirs = [reports_dir, reports_dir / "security"]
    if docs_dir is not None:
        search_dirs.append(docs_dir)
    if matrix_dir is not None:
        search_dirs.append(matrix_dir)

    for folder in search_dirs:
        if not folder.is_dir():
            continue
        for filename in REPORT_FILES:
            if filename not in copied_reports and _copy_if_file(folder / filename, reports_out / filename):
                copied_reports.add(filename)

    if "Backtest_Matrix_Summary.html" not in copied_reports and "backtest_matrix_summary.html" in copied_reports:
        target = reports_out / "Backtest_Matrix_Summary.html"
        if not target.exists():
            copy2(reports_out / "backtest_matrix_summary.html", target)
        copied_reports.add("Backtest_Matrix_Summary.html")

    charts_out = output_dir / "charts"
    charts_html = []
    for filename, alt in CHART_FILES:
        if _copy_if_file(reports_dir / filename, charts_out / filename):
            charts_html.append(
                f'<div class="chart-box"><img src="charts/{escape(filename, quote=True)}" alt="{escape(alt, quote=True)}"></div>'
            )
    charts_section = (
        f'<h2>Visual Analytics</h2><section class="charts">{"".join(charts_html)}</section>'
        if charts_html
        else ""
    )

    cards_spec = [
        ("Allure Test Report", "Interactive suite timelines, retries, categories, and historical trends.", "allure/index.html", has_allure),
        ("Playwright Cross-Browser UI", "Chromium, Firefox, WebKit & mobile viewports E2E, responsive, and a11y evidence.", "playwright/index.html", has_playwright),
        ("Executive QA Summary", "Quality gate decision, source completeness, and pass rate calculations.", "reports/Test_Execution_Summary.html", "Test_Execution_Summary.html" in copied_reports),
        ("Detailed Workflow Jobs Report", "Per-job execution breakdown from the GitHub Actions pipeline.", "reports/Detailed_QA_Report.html", "Detailed_QA_Report.html" in copied_reports),
        ("Financial & Protection Report", "Decimal finance, fee oracles, and balance protection validation.", "reports/Financial_Validation_Report.html", "Financial_Validation_Report.html" in copied_reports),
        ("Security & Dependency Audit", "Trivy secrets/misconfig, pip-audit, and npm audit findings.", "reports/Security_Audit_Summary.html", "Security_Audit_Summary.html" in copied_reports),
        ("Backtest Matrix (4,032 Cases)", "Parameter schema coverage and preview campaign validation report.", "reports/Backtest_Matrix_Summary.html", "Backtest_Matrix_Summary.html" in copied_reports),
        ("Requirements Traceability Matrix", "PRD functional/NFR requirements mapped to automated test cases.", "reports/REQUIREMENTS_TRACEABILITY_MATRIX.html", "REQUIREMENTS_TRACEABILITY_MATRIX.html" in copied_reports),
        ("API Endpoint Inventory", "FastAPI OpenAPI endpoints verified against authentication policies.", "reports/API_ENDPOINT_INVENTORY.html", "API_ENDPOINT_INVENTORY.html" in copied_reports),
        ("Master Test Case Catalog", "Full discovered test inventory across pytest, Playwright, and node:test.", "reports/MASTER_TEST_CASE_CATALOG.html", "MASTER_TEST_CASE_CATALOG.html" in copied_reports),
    ]
    report_cards = []
    for title, desc, rel_href, exists in cards_spec:
        action = (
            f'<a class="card-link" href="{escape(rel_href, quote=True)}">Open Report →</a>'
            if exists
            else '<span class="card-muted">Not generated in this run</span>'
        )
        report_cards.append(f'<article class="card"><strong>{escape(title)}</strong><p>{escape(desc)}</p>{action}</article>')

    download_candidates = [
        ("summary.json", "summary.json"),
        ("Test Results CSV", "reports/Test_Execution_Results.csv"),
        ("Job Results CSV", "reports/Workflow_Job_Results.csv"),
        ("Sanitized JUnit ZIP", "reports/JUnit_Results.zip"),
        ("Traceability CSV", "reports/REQUIREMENTS_TRACEABILITY_MATRIX.csv"),
        ("API Inventory CSV", "reports/API_ENDPOINT_INVENTORY.csv"),
    ]
    downloads = [
        f'<a href="{escape(href, quote=True)}">{escape(label)}</a>'
        for label, href in download_candidates
        if (output_dir / href).is_file()
    ]

    decision = summary.get("decision", "INCOMPLETE")
    decision_label, accent = DECISION_STYLE.get(decision, ("PARTIAL", "#965809"))
    counts = summary.get("counts", {})
    clean_repo = safe_github_repo(repo)
    clean_sha = (sha or summary.get("sha", ""))[:40]
    clean_run = run_id or str(summary.get("run_id", "local"))
    short_sha = clean_sha[:7] or "local"
    commit_html = (
        f'<a href="https://github.com/{escape(clean_repo, quote=True)}/commit/{escape(clean_sha, quote=True)}"><code>{escape(short_sha)}</code></a>'
        if clean_repo and clean_sha and clean_sha != "local"
        else f"<code>{escape(short_sha)}</code>"
    )
    run_html = (
        f'<a href="https://github.com/{escape(clean_repo, quote=True)}/actions/runs/{escape(clean_run, quote=True)}">#{escape(clean_run)}</a>'
        if clean_repo and clean_run.isdigit()
        else f"#{escape(clean_run)}"
    )

    now_utc = datetime.now(UTC)
    now_ist = now_utc.astimezone(ZoneInfo(os.getenv("QA_REPORT_TIMEZONE", "Asia/Kolkata")))
    findings = summary.get("findings", []) + [
        f"Missing required suite: {item}" for item in summary.get("missing_required", [])
    ]
    grouped = summary.get("grouped", {})

    template = Path(__file__).with_name("templates") / "pages_index.html"
    rendered = Template(template.read_text()).substitute(
        accent=accent,
        decision=escape(decision),
        decision_label=escape(decision_label),
        branch=escape(summary.get("branch") or branch or "main"),
        commit_html=commit_html,
        run_html=run_html,
        attempt=escape(str(run_attempt or summary.get("run_attempt", "1"))),
        timestamp_ist=escape(now_ist.strftime("%Y-%m-%d %H:%M:%S %Z")),
        timestamp_utc=escape(now_utc.strftime("%Y-%m-%d %H:%M:%S UTC")),
        executed=escape(str(summary.get("executed", 0))),
        passed=escape(str(counts.get("passed", 0))),
        failed=escape(str(counts.get("failed", 0))),
        flaky=escape(str(counts.get("flaky", 0))),
        skipped=escape(str(counts.get("skipped", 0))),
        pass_rate=escape(f"{summary['pass_percent']}%" if summary.get("pass_percent") is not None else "Unavailable"),
        completion=escape(f"{summary['execution_percent']}%" if summary.get("execution_percent") is not None else "Unavailable"),
        report_cards="".join(report_cards),
        charts_section=charts_section,
        browser_table=_breakdown_table(grouped.get("browser", {})),
        module_table=_breakdown_table(grouped.get("module", {})),
        sources_table=_sources_table(summary.get("sources", {})),
        jobs_table=_jobs_table(jobs_json),
        findings_html=escape(" · ".join(findings) if findings else "All quality gates and suite assertions passed."),
        downloads_html="".join(downloads) or "<span class='card-muted'>No downloadable files available.</span>",
    )
    index_path = output_dir / "index.html"
    index_path.write_text(rendered)
    return index_path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--summary", type=Path, required=True)
    parser.add_argument("--reports-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--docs-dir", type=Path)
    parser.add_argument("--matrix-dir", type=Path)
    parser.add_argument("--jobs-json", type=Path)
    parser.add_argument("--repo", default=os.getenv("GITHUB_REPOSITORY", ""))
    parser.add_argument("--run-id", default=os.getenv("GITHUB_RUN_ID", "local"))
    parser.add_argument("--run-attempt", default=os.getenv("GITHUB_RUN_ATTEMPT", "1"))
    parser.add_argument("--sha", default=os.getenv("GITHUB_SHA", ""))
    parser.add_argument("--branch", default=os.getenv("GITHUB_REF_NAME", "main"))
    parser.add_argument("--pages-url", default=os.getenv("QA_REPORT_PAGES_URL", ""))
    args = parser.parse_args()
    out = publish_site(
        args.summary,
        args.reports_dir,
        args.output,
        docs_dir=args.docs_dir,
        matrix_dir=args.matrix_dir,
        jobs_json=args.jobs_json,
        repo=args.repo,
        run_id=args.run_id,
        run_attempt=args.run_attempt,
        sha=args.sha,
        branch=args.branch,
        pages_url=args.pages_url,
    )
    print(f"Published static GitHub Pages bundle to {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
