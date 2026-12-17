"""Render QA-only mail and send through an approved STARTTLS relay."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import smtplib
import sqlite3
import ssl
import time
from contextlib import closing
from datetime import datetime
from email import policy
from email.message import EmailMessage
from email.utils import formataddr
from html import escape
from pathlib import Path
from string import Template
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

ATTACHMENTS = (
    ("Detailed_QA_Report.html", "text", "html"),
    ("Workflow_Job_Results.csv", "text", "csv"),
    ("Test_Execution_Summary.html", "text", "html"),
    ("Test_Execution_Results.csv", "text", "csv"),
    ("Deployment_Validation_Report.html", "text", "html"),
    ("Financial_Validation_Report.html", "text", "html"),
    ("Security_Audit_Summary.html", "text", "html"),
    ("Backtest_Matrix_Summary.html", "text", "html"),
    ("JUnit_Results.zip", "application", "zip"),
    ("Requirements_Traceability_Matrix.csv", "text", "csv"),
    ("Security_Report.html", "text", "html"),
    ("Performance_Report.html", "text", "html"),
    ("Allure_Report.zip", "application", "zip"),
)
SMTP_HOSTS = {"smtp.gmail.com", "smtp-relay.brevo.com", "smtp-relay.sendinblue.com"}
ADDRESS = re.compile(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
CHARTS = {
    "distribution": "Test result distribution",
    "modules": "Module test results",
    "suites": "Test suite results",
    "pass-trend": "Historical pass rate",
    "performance-trend": "Historical performance",
}
STATUS = {"GO": ("PASS", "#117456"), "NO-GO": ("FAIL", "#a52a3b"), "INCOMPLETE": ("PARTIAL", "#965809")}


def addresses(value):
    result = [address.strip() for address in value.split(",") if address.strip()]
    if any(not ADDRESS.fullmatch(address) for address in result):
        raise ValueError("Invalid QA reporting mailbox")
    return list(dict.fromkeys(result))


def report_key(summary):
    identity = [summary.get(key, "") for key in ("deployment_id", "sha", "run_id", "run_attempt")]
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()


def trusted_link(raw: str, *, allow_pages: bool = False) -> str:
    value = raw.strip()
    if not value:
        return ""
    url = urlsplit(value)
    host_ok = url.netloc == "github.com" or (
        allow_pages and (url.netloc == "github.com" or url.netloc.endswith(".github.io"))
    )
    valid = (
        url.scheme == "https"
        and host_ok
        and url.username is None
        and url.password is None
        and not url.query
        and not url.fragment
    )
    return value if valid else ""


def _pill(state: str) -> str:
    low = state.lower()
    cls = "ok" if low in {"available", "passed", "success", "go", "pass"} else "bad" if low in {"failed", "failure", "no-go", "timed_out", "fail"} else "warn"
    return f'<span class="badge {cls}">{escape(state)}</span>'


def _ratio_bar(counts: dict, total: int) -> str:
    if total <= 0:
        return ""
    segs = [
        ("passed", "#10b981"),
        ("flaky", "#f59e0b"),
        ("failed", "#ef4444"),
        ("skipped", "#64748b"),
        ("blocked", "#d97706"),
    ]
    cells = "".join(
        f'<td width="{max(1, round(100 * int(counts[k]) / total))}%" style="height:10px;background:{col}"></td>'
        for k, col in segs
        if int(counts.get(k, 0)) > 0
    )
    if not cells:
        return ""
    return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bar-wrap"><tr>{cells}</tr></table>'


def _kpi_infographics(summary: dict, counts: dict, pass_rate: str, completion: str) -> str:
    executed = int(summary.get("executed", 0))
    passed = int(counts.get("passed", 0))
    failed = int(counts.get("failed", 0))
    flaky = int(counts.get("flaky", 0))
    skipped = int(counts.get("skipped", 0))
    blocked = int(counts.get("blocked", 0))
    retried = int(summary.get("retried", 0))
    total = max(executed + skipped + blocked, 1)
    cards = [
        ("Executed", str(executed), f"{summary.get('discovered_in_reports', executed)} discovered", "#0f172a"),
        ("Passed", str(passed), f"{pass_rate} pass rate", "#065f46"),
        ("Failed", str(failed), "0 failures" if failed == 0 else "Action required", "#065f46" if failed == 0 else "#991b1b"),
        ("Flaky", str(flaky), f"{retried} retried", "#52677a" if flaky == 0 else "#92400e"),
        ("Skipped / Blocked", f"{skipped} / {blocked}", "Not executed" if executed == 0 else completion + " ran", "#52677a"),
    ]
    tds = "".join(
        f'<td class="kpi" width="20%"><small>{lbl}</small><strong style="color:{col}">{escape(val)}</strong><span>{escape(sub)}</span></td>'
        for lbl, val, sub, col in cards
    )
    return f'<table role="presentation" width="100%" class="kpis"><tr>{tds}</tr></table>{_ratio_bar(counts, total)}'


def _insight_cards(summary: dict, security: dict | None) -> str:
    browsers = summary.get("grouped", {}).get("browser", {})
    panels = []
    if browsers:
        rows = []
        for name in sorted(browsers):
            b = browsers[name]
            p, f = int(b.get("passed", 0)), int(b.get("failed", 0))
            fl = int(b.get("flaky", 0))
            tot = max(p + f + fl, 1)
            pct = round(100 * p / tot)
            bar_col = "#10b981" if f == 0 else "#ef4444"
            rows.append(
                f'<tr><td><strong>{escape(name)}</strong></td>'
                f'<td width="38%"><table width="100%" cellpadding="0" cellspacing="0" style="background:#e2e8f0;border-radius:999px;overflow:hidden"><tr><td width="{pct}%" style="height:7px;background:{bar_col}"></td><td></td></tr></table></td>'
                f'<td class="num">{p} pass · {f} fail</td></tr>'
            )
        panels.append(f'<div class="card"><h2>Cross-Browser Matrix ({len(browsers)} Projects)</h2><table class="tbl">{"".join(rows)}</table></div>')

    if security:
        sec_rows = [
            ("Trivy Secrets", str(security.get("trivy_secrets", 0))),
            ("Container Misconfigs", str(security.get("trivy_misconfigurations", 0))),
            ("NPM Critical CVEs", str(security.get("npm_vulnerabilities", {}).get("critical", 0))),
            ("Package Advisories", str(security.get("advisory_count", 0))),
        ]
        sec_html = "".join(f'<tr><td>{k}</td><td class="num"><strong>{escape(v)}</strong></td></tr>' for k, v in sec_rows)
        panels.append(f'<div class="card"><h2>Security &amp; Packaging Posture {_pill(str(security.get("status", "passed")))}</h2><table class="tbl">{sec_html}</table></div>')

    if not panels:
        return ""
    if len(panels) == 2:
        return f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:4px"><tr><td width="50%" valign="top" style="padding-right:7px">{panels[0]}</td><td width="50%" valign="top" style="padding-left:7px">{panels[1]}</td></tr></table>'
    return "".join(panels)


def render(summary, attachments, artifact_url, charts, pages_url="", security=None):
    decision = summary["decision"]
    decision_badge, accent = STATUS[decision]
    counts = summary.get("counts", {})
    sources = summary.get("sources", {})
    findings = summary.get("findings", []) + [
        f"Required evidence missing: {name}" for name in summary.get("missing_required", [])
    ]
    timestamp = datetime.now(ZoneInfo(os.getenv("QA_REPORT_TIMEZONE", "Asia/Kolkata"))).strftime("%Y-%m-%d %H:%M:%S %Z")
    suite_sources = {k: v for k, v in sources.items() if not k.startswith("Job · ")}
    job_sources = {k[6:]: v for k, v in sources.items() if k.startswith("Job · ")}

    if suite_sources:
        s_rows = []
        for name, item in suite_sources.items():
            sc = item.get("counts", {})
            s_rows.append(
                f'<tr><td><strong>{escape(str(name))}</strong></td><td>{_pill(str(item.get("state", "unknown")))}</td>'
                f'<td class="num">{sc.get("passed", "—")}</td><td class="num">{sc.get("failed", "—")}</td>'
                f'<td class="num">{sc.get("flaky", "—")}</td><td class="num">{sc.get("skipped", "—")}</td></tr>'
            )
        suites_table = (
            '<table class="tbl"><thead><tr><th>Suite</th><th>State</th><th class="num">Passed</th>'
            f'<th class="num">Failed</th><th class="num">Flaky</th><th class="num">Skipped</th></tr></thead><tbody>{"".join(s_rows)}</tbody></table>'
        )
    else:
        suites_table = "<p style='margin:0;color:#52677a'>No suite evidence records attached.</p>"

    jobs_section = ""
    if job_sources:
        j_rows = "".join(
            f'<tr><td>{escape(name)}</td><td class="num">{_pill(str(item.get("state", "unknown")))}</td></tr>'
            for name, item in job_sources.items()
        )
        jobs_section = f'<div class="card"><h2>GitHub Actions Jobs ({len(job_sources)})</h2><table class="tbl">{j_rows}</table></div>'

    link = trusted_link(artifact_url)
    live_base = trusted_link(pages_url, allow_pages=True).rstrip("/")
    plain_links = []
    if live_base:
        plain_links.extend([
            f"Live QA Portal (GitHub Pages): {live_base}/",
            f"Live Allure Report: {live_base}/allure/",
            f"Live Playwright Report: {live_base}/playwright/",
        ])
    if link:
        plain_links.append(f"GitHub Actions Run: {link}")
    plain = (
        f"Delta Research QA · {decision}\n"
        f"Workflow: {summary.get('workflow', 'Local verification')}\n"
        f"Deployment: {summary.get('deployment_status', 'unknown')}\n"
        f"Build: {summary.get('run_id', '')} · Commit: {summary.get('sha', '')}\n"
        f"Executed: {summary.get('executed', 0)} · Pass rate: {summary.get('pass_percent')}%\n"
        + "\n".join(f"{key}: {value}" for key, value in counts.items())
        + "\n" + "\n".join(findings) + f"\nAttachments: {attachments}\n"
        + "\n".join(plain_links) + f"\nGenerated {timestamp}"
    )

    raw_sha = str(summary.get("sha", ""))
    short_sha = escape(raw_sha[:7] or "local")
    pass_rate = percentage(summary.get("pass_percent"))
    completion = percentage(summary.get("execution_percent"))

    if live_base:
        btns = [
            ("Open Live QA Portal", f"{live_base}/", "btn"),
            ("Allure Report", f"{live_base}/allure/", "btn btn-t"),
            ("Playwright Cross-Browser", f"{live_base}/playwright/", "btn btn-b"),
            ("Financial Report", f"{live_base}/reports/Financial_Validation_Report.html", "btn btn-s"),
            ("Security Audit", f"{live_base}/reports/Security_Audit_Summary.html", "btn btn-s"),
            ("Traceability Matrix", f"{live_base}/reports/REQUIREMENTS_TRACEABILITY_MATRIX.html", "btn btn-s"),
        ]
        if link:
            btns.append(("Workflow Run", link, "btn btn-s"))
        btn_html = "".join(f'<a href="{escape(href, quote=True)}" class="{cls}">{escape(label)}</a>' for label, href, cls in btns)
        live_reports_html = f'<div class="card"><h2>Live Interactive Reports (GitHub Pages)</h2><div>{btn_html}</div></div>'
    else:
        live_reports_html = ""

    charts_html = "".join(
        f'<div class="card"><h2>{escape(CHARTS[name])}</h2>'
        f'<img src="cid:{name}@qa.delta.invalid" alt="{escape(CHARTS[name])}" width="100%" style="display:block;width:100%;max-width:100%;height:auto;border-radius:8px"></div>'
        for name in charts
    )
    att_pills = "".join(f'<span class="att">{escape(part.strip())}</span>' for part in attachments.split(",") if part.strip())

    values = {
        "workflow": escape(str(summary.get("workflow", "Delta Research QA"))),
        "branch": escape(str(summary.get("branch") or "main")),
        "environment": escape(str(summary.get("environment") or "ci")),
        "run": escape(str(summary.get("run_id") or "local")),
        "attempt": escape(str(summary.get("run_attempt") or "1")),
        "commit_html": short_sha,
        "deployment": escape(str(summary.get("deployment_status", "unknown"))),
        "deployment_id": escape(str(summary.get("deployment_id") or "—")),
        "timestamp": escape(timestamp),
        "accent": accent,
        "decision_badge": escape(f"{decision} · {decision_badge}"),
        "pass_rate": escape(pass_rate),
        "completion": escape(completion),
        "kpi_infographics": _kpi_infographics(summary, counts, pass_rate, completion),
        "live_reports": live_reports_html,
        "insight_cards": _insight_cards(summary, security),
        "charts": charts_html,
        "suites_table": suites_table,
        "jobs_section": jobs_section,
        "findings": escape(" · ".join(findings) if findings else "All quality gates and mandatory suites passed cleanly."),
        "attachments": att_pills,
        "link": f'<a href="{escape(link, quote=True)}">Open authorized workflow artifacts</a>' if link else "Workflow artifact link unavailable.",
    }
    template = Path(__file__).with_name("templates") / "deployment_report.html"
    return plain, Template(template.read_text()).substitute(values)


def percentage(value):
    return f"{value}%" if value is not None else "Unavailable"


def build_message(summary, directory, sender, to, cc, bcc, budget, artifact_url="", pages_url=""):
    included = []
    omitted = []
    for name, kind, subtype in ATTACHMENTS:
        path = directory / name
        if not path.is_file() or path.is_symlink():
            omitted.append(f"{name} unavailable")
        elif path.stat().st_size > budget:
            omitted.append(f"{name} over budget")
        else:
            included.append((name, kind, subtype, path.read_bytes()))

    security = None
    for candidate in (directory / "security-summary.json", directory / "security" / "security-summary.json"):
        if candidate.is_file() and not candidate.is_symlink() and candidate.stat().st_size <= 256_000:
            try:
                security = json.loads(candidate.read_text())
                break
            except (OSError, ValueError):
                pass

    charts = {}
    for name in CHARTS:
        path = directory / f"{name}.png"
        if path.is_file() and not path.is_symlink() and path.stat().st_size < min(600_000, budget):
            payload = path.read_bytes()
            if payload.startswith(b"\x89PNG\r\n\x1a\n"):
                charts[name] = payload
    omitted.append("Raw traces & archives in Live Portal")
    while True:
        label = ", ".join(record[0] for record in included) or "None"
        plain, html = render(summary, f"{label}. {'; '.join(omitted)}.", artifact_url, charts, pages_url, security)
        message = EmailMessage(policy=policy.SMTP)
        icon, _ = STATUS[summary["decision"]]
        if summary.get("deployment_status") in {"failure", "cancelled", "timed_out"}:
            icon = "FAIL"
        message["Subject"] = f"[{icon}] Delta Research | {summary.get('environment', 'QA').title()} QA Report | Build #{summary.get('run_id', 'local')}"
        message["From"] = formataddr((os.getenv("QA_REPORT_SENDER_NAME", "Delta Research | Quality Engineering"), sender))
        message["To"] = ", ".join(to)
        if cc:
            message["Cc"] = ", ".join(cc)
        message["Message-ID"] = f"<qa-{report_key(summary)}@{sender.split('@')[1]}>"
        message.set_content(plain)
        message.add_alternative(html, subtype="html")
        html_part = message.get_body(preferencelist=("html",))
        for name, payload in charts.items():
            html_part.add_related(payload, maintype="image", subtype="png", cid=f"<{name}@qa.delta.invalid>")
        for name, kind, subtype, payload in included:
            message.add_attachment(payload, maintype=kind, subtype=subtype, filename=name)
        if len(message.as_bytes()) <= budget:
            return message, list(dict.fromkeys(to + cc + bcc))
        if charts:
            omitted.append(f"{CHARTS[charts.popitem()[0]]} chart over wire-size budget")
            continue
        if not included:
            raise ValueError("QA email body exceeds the wire-size budget")
        largest = max(included, key=lambda item: len(item[3]))
        included.remove(largest)
        omitted.append(f"{largest[0]} over wire-size budget")


def deliver(message, envelope, sender, password, ledger, *, host="smtp.gmail.com", user=None):
    """Only retry connection failures before submission. Reserve the identity before DATA."""
    if host not in SMTP_HOSTS:
        raise ValueError("Unsupported QA SMTP relay")
    ledger.parent.mkdir(parents=True, exist_ok=True)
    identity = str(message["Message-ID"])
    with closing(sqlite3.connect(ledger)) as connection:
        connection.execute("CREATE TABLE IF NOT EXISTS mail (identity TEXT PRIMARY KEY, status TEXT NOT NULL)")
        if connection.execute("SELECT 1 FROM mail WHERE identity = ?", (identity,)).fetchone():
            return "duplicate-suppressed"
        server = None
        for attempt in range(3):
            try:
                server = smtplib.SMTP(host, 587, timeout=15)
                server.ehlo()
                server.starttls(context=ssl.create_default_context())
                server.ehlo()
                server.login(user or sender, password)
                break
            except (OSError, smtplib.SMTPException) as exc:
                if server:
                    server.close()
                transient = isinstance(exc, (TimeoutError, ConnectionError, smtplib.SMTPServerDisconnected))
                transient |= isinstance(exc, smtplib.SMTPResponseException) and 400 <= exc.smtp_code < 500
                if not transient or attempt == 2:
                    raise
                time.sleep(attempt + 1)
        try:
            result = connection.execute("INSERT OR IGNORE INTO mail VALUES (?, 'submission-pending')", (identity,))
            connection.commit()
            if not result.rowcount:
                return "duplicate-suppressed"
            refused = server.send_message(message, from_addr=sender, to_addrs=envelope)
            status = "partially-accepted" if refused else "accepted"
            connection.execute("UPDATE mail SET status = ? WHERE identity = ?", (status, identity))
            connection.commit()
            return status
        finally:
            server.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--summary", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--send", action="store_true")
    args = parser.parse_args()
    try:
        summary = json.loads(args.summary.read_text())
        sender = os.getenv("QA_SMTP_FROM") or os.getenv("QA_GMAIL_ADDRESS") or ("qa@example.invalid" if not args.send else "")
        to = addresses(os.getenv("QA_REPORT_RECIPIENTS") or ("reviewer@example.invalid" if not args.send else ""))
        cc = addresses(os.getenv("QA_REPORT_CC", ""))
        bcc = addresses(os.getenv("QA_REPORT_BCC", ""))
        if not ADDRESS.fullmatch(sender) or not to:
            raise ValueError("Valid sender and QA recipients are required")
        limit = float(os.getenv("QA_REPORT_MAX_ATTACHMENT_MB", "15"))
        if not 0 < limit <= 20:
            raise ValueError("Invalid QA wire-size limit")
        message, envelope = build_message(
            summary, args.summary.parent, sender, to, cc, bcc, int(limit * 1024 * 1024),
            os.getenv("QA_REPORT_ARTIFACT_URL", ""),
            os.getenv("QA_REPORT_PAGES_URL") or summary.get("pages_url", ""),
        )
        args.output.mkdir(parents=True, exist_ok=True)
        if not args.send:
            (args.output / "qa-report.eml").write_bytes(message.as_bytes())
            (args.output / "qa-report.html").write_text(message.get_body(preferencelist=("html",)).get_content())
            print(json.dumps({"qa_delivery": "dry-run"}))
            return 0
        password = os.getenv("QA_SMTP_PASSWORD") or os.getenv("QA_GMAIL_APP_PASSWORD")
        if os.getenv("QA_REPORT_ENABLED", "").lower() != "true" or not password:
            raise ValueError("QA mail delivery is disabled or credentials are missing")
        host = os.getenv("QA_SMTP_HOST") or "smtp.gmail.com"
        port = os.getenv("QA_SMTP_PORT") or "587"
        tls = os.getenv("QA_SMTP_USE_TLS") or "true"
        if port != "587" or tls.lower() != "true":
            raise ValueError("QA delivery requires STARTTLS on port 587")
        user = os.getenv("QA_SMTP_USER") or os.getenv("QA_GMAIL_ADDRESS") or sender
        status = deliver(message, envelope, sender, password, args.output / "delivery.sqlite", host=host, user=user)
        result = {"qa_delivery": status}
        (args.output / "delivery.json").write_text(json.dumps(result))
        print(json.dumps(result))
        return int(status == "partially-accepted")
    except (OSError, ValueError, KeyError, TypeError, smtplib.SMTPException, sqlite3.Error) as exc:
        failure = {"qa_delivery": "failed_or_uncertain", "error_type": type(exc).__name__}
        if isinstance(exc, smtplib.SMTPResponseException):
            failure["smtp_code"] = exc.smtp_code
        print(json.dumps(failure))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
