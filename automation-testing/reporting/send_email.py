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


def render(summary, attachments, artifact_url, charts, pages_url=""):
    decision = summary["decision"]
    _, accent = STATUS[decision]
    counts = summary.get("counts", {})
    sources = summary.get("sources", {})
    findings = summary.get("findings", []) + [
        f"Required evidence missing: {name}" for name in summary.get("missing_required", [])
    ]
    timestamp = datetime.now(ZoneInfo(os.getenv("QA_REPORT_TIMEZONE", "Asia/Kolkata"))).strftime("%Y-%m-%d %H:%M:%S %Z")
    def html_table(values):
        return "".join(
            f'<tr><th scope="row" align="left" bgcolor="#eef4f8">{escape(str(key))}</th><td>{escape(str(value))}</td></tr>'
            for key, value in values.items()
        )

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
    data = {
        "workflow": summary.get("workflow", "Local verification"),
        "deployment": summary.get("deployment_status", "unknown"), "decision": decision,
        "run": summary.get("run_id", ""), "attempt": summary.get("run_attempt", ""),
        "environment": summary.get("environment", ""), "sha": summary.get("sha", ""),
        "deployment_id": summary.get("deployment_id") or "—", "executed": summary.get("executed", 0),
        "pass_rate": percentage(summary.get("pass_percent")), "completion": percentage(summary.get("execution_percent")),
        "findings": " · ".join(findings), "attachments": attachments, "timestamp": timestamp,
    }
    values = {key: escape(str(value)) for key, value in data.items()}
    if live_base:
        portal_href = escape(f"{live_base}/", quote=True)
        allure_href = escape(f"{live_base}/allure/", quote=True)
        pw_href = escape(f"{live_base}/playwright/", quote=True)
        exec_href = escape(f"{live_base}/reports/Test_Execution_Summary.html", quote=True)
        live_reports_html = (
            '<div style="margin:16px 0;padding:14px 16px;background:#eef6fb;border-left:4px solid #0e7490">'
            '<strong style="display:block;margin-bottom:6px;color:#0f2b46">Live Interactive Reports (GitHub Pages)</strong>'
            f'<a href="{portal_href}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#14283c;color:#fff;text-decoration:none;font-weight:bold">Open QA Portal</a>'
            f'<a href="{allure_href}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#0e7490;color:#fff;text-decoration:none;font-weight:bold">Allure Report</a>'
            f'<a href="{pw_href}" style="display:inline-block;margin:4px 8px 4px 0;padding:8px 14px;background:#1d4ed8;color:#fff;text-decoration:none;font-weight:bold">Playwright Cross-Browser</a>'
            f'<a href="{exec_href}" style="display:inline-block;margin:4px 0;padding:8px 14px;background:#334155;color:#fff;text-decoration:none;font-weight:bold">Executive Summary</a>'
            '</div>'
        )
    else:
        live_reports_html = ""
    values.update(
        accent=accent, counts=html_table(counts),
        charts="".join(
            f'<p><img src="cid:{name}@qa.delta.invalid" alt="{CHARTS[name]}" width="580" '
            'style="display:block;width:100%;max-width:580px;height:auto"></p>' for name in charts
        ),
        sources=html_table({key: item["state"] for key, item in sources.items()}),
        live_reports=live_reports_html,
        link=f'<a href="{escape(link, quote=True)}">Open authorized workflow artifacts</a>' if link else "Workflow artifact link unavailable.",
    )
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

    charts = {}
    for name in CHARTS:
        path = directory / f"{name}.png"
        if path.is_file() and not path.is_symlink() and path.stat().st_size < min(350_000, budget):
            payload = path.read_bytes()
            if payload.startswith(b"\x89PNG\r\n\x1a\n"):
                charts[name] = payload
    omitted.append("Raw reports and browser evidence are available in the live portal and authorized CI artifacts")
    while True:
        label = ", ".join(record[0] for record in included) or "None"
        plain, html = render(summary, f"{label}. {'; '.join(omitted)}.", artifact_url, charts, pages_url)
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
