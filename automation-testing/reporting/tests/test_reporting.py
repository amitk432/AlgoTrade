import smtplib
import sys
from email import policy
from email.parser import BytesParser
from pathlib import Path
from unittest.mock import Mock

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import send_email as mail
from aggregate_results import aggregate

CONFIG = {"mandatory_suites": ["smoke"], "minimum_pass_percent": 98, "maximum_flaky_percent_exclusive": 2}


def test_missing_or_corrupt_evidence_is_incomplete(tmp_path):
    bad = tmp_path / "bad.xml"
    bad.write_text("<testsuite")
    summary, records = aggregate({"smoke": bad}, ["smoke"], CONFIG)
    assert summary["decision"] == "INCOMPLETE"
    assert summary["pass_percent"] is None
    assert summary["missing_required"] == ["smoke"]
    assert records == []


def test_skipped_mandatory_and_duplicate_suites(tmp_path):
    regular = tmp_path / "run.xml"
    regular.write_text('<testsuite tests="2"><testcase classname="test" name="pass"/>'
                       '<testcase classname="test" name="skip"><skipped/></testcase></testsuite>')
    summary, records = aggregate({"api": regular, "smoke": regular}, ["api", "smoke"], CONFIG)
    assert summary["decision"] == "NO-GO"
    assert summary["executed"] == 1
    assert summary["pass_percent"] == 100
    assert summary["execution_percent"] == 50
    assert len(records) == 2


@pytest.fixture
def message(tmp_path):
    summary, _ = aggregate({}, [], CONFIG)
    summary["findings"] = ["<script>synthetic marker</script>"]
    (tmp_path / "Test_Execution_Summary.html").write_text("<h1>Generated local summary</h1>")
    return mail.build_message(summary, tmp_path, "qa@example.invalid",
                              ["to@example.invalid"], ["cc@example.invalid"], ["bcc@example.invalid"], 100_000)


def test_mime_structure_has_escaped_html_and_envelope_only_bcc(message):
    email, envelope = message
    parsed = BytesParser(policy=policy.default).parsebytes(email.as_bytes())
    assert "bcc@example.invalid" in envelope
    assert parsed["Bcc"] is None
    assert "&lt;script&gt;" in parsed.get_body(("html",)).get_content()
    assert "<script>" not in parsed.get_body(("html",)).get_content()
    assert parsed.get_body(("plain",)).get_content()
    assert [part.get_filename() for part in parsed.iter_attachments()] == ["Test_Execution_Summary.html"]


def test_budget_removes_large_attachment_and_invalid_recipients_are_rejected(tmp_path):
    (tmp_path / "Test_Execution_Summary.html").write_text("x" * 9_000)
    summary, _ = aggregate({}, [], CONFIG)
    email, _ = mail.build_message(summary, tmp_path, "qa@example.invalid", ["to@example.invalid"], [], [], 10_000)
    assert len(email.as_bytes()) <= 10_000
    assert list(email.iter_attachments()) == []
    with pytest.raises(ValueError):
        mail.addresses("qa@example.invalid\nBcc: unwanted@example.invalid")


def test_ambiguous_send_remains_reserved_and_is_never_retried(tmp_path, monkeypatch, message):
    server = Mock()
    server.send_message.side_effect = smtplib.SMTPServerDisconnected("uncertain DATA")
    smtp = Mock(return_value=server)
    monkeypatch.setattr(mail.smtplib, "SMTP", smtp)
    email, envelope = message
    ledger = tmp_path / "delivery.sqlite"
    with pytest.raises(smtplib.SMTPServerDisconnected):
        mail.deliver(email, envelope, "qa@example.invalid", "synthetic", ledger)
    assert mail.deliver(email, envelope, "qa@example.invalid", "synthetic", ledger) == "duplicate-suppressed"
    server.starttls.assert_called_once()
    server.send_message.assert_called_once()
    smtp.assert_called_once()


def test_transient_failure_before_submission_can_retry(tmp_path, monkeypatch, message):
    server = Mock()
    server.send_message.return_value = {}
    smtp = Mock(side_effect=[TimeoutError, server])
    monkeypatch.setattr(mail.smtplib, "SMTP", smtp)
    monkeypatch.setattr(mail.time, "sleep", Mock())
    email, envelope = message
    assert mail.deliver(email, envelope, "qa@example.invalid", "synthetic", tmp_path / "ledger.sqlite") == "accepted"
    assert smtp.call_count == 2
    server.send_message.assert_called_once()


def test_send_requires_configuration(tmp_path, monkeypatch):
    summary, _ = aggregate({}, [], CONFIG)
    import json
    path = tmp_path / "summary.json"
    path.write_text(json.dumps(summary))
    monkeypatch.delenv("QA_GMAIL_APP_PASSWORD", raising=False)
    monkeypatch.setenv("QA_GMAIL_ADDRESS", "qa@example.invalid")
    monkeypatch.setenv("QA_REPORT_RECIPIENTS", "reviewer@example.invalid")
    monkeypatch.setattr(sys, "argv", ["send_email", "--summary", str(path), "--output", str(tmp_path), "--send"])
    mock = Mock()
    monkeypatch.setattr(mail.smtplib, "SMTP", mock)
    assert mail.main() == 1
    mock.assert_not_called()


def test_brevo_relay_uses_separate_login_and_verified_starttls(tmp_path, monkeypatch, message):
    server = Mock()
    server.send_message.return_value = {}
    open_session = Mock(return_value=server)
    monkeypatch.setattr(mail.smtplib, "SMTP", open_session)
    email, envelope = message
    assert mail.deliver(
        email, envelope, "qa@example.invalid", "synthetic", tmp_path / "relay.sqlite",
        host="smtp-relay.brevo.com", user="relay@example.invalid",
    ) == "accepted"
    open_session.assert_called_once_with("smtp-relay.brevo.com", 587, timeout=15)
    server.login.assert_called_once_with("relay@example.invalid", "synthetic")
    assert server.starttls.call_args.kwargs["context"].check_hostname
    server.send_message.assert_called_once_with(email, from_addr="qa@example.invalid", to_addrs=envelope)


def test_completion_without_trusted_artifact_keeps_verified_job_outcome(tmp_path, monkeypatch):
    import json

    from completion_summary import main

    monkeypatch.chdir(tmp_path)
    for key, value in {
        "QA_PARENT_NAME": "CI — PR & Main Validation", "QA_PARENT_CONCLUSION": "failure",
        "QA_COMMIT_SHA": "expected-commit", "QA_RUN_ID": "17", "QA_RUN_ATTEMPT": "2",
    }.items():
        monkeypatch.setenv(key, value)
    Path("parent-evidence").mkdir()
    Path("parent-evidence/summary.json").write_text(json.dumps({
        "sha": "different-commit", "run_id": "17", "run_attempt": "2", "decision": "GO", "executed": 123,
    }))
    Path("parent-jobs.json").write_text(json.dumps([{
        "jobs": [{"name": "=fixture <job>", "conclusion": "failure"}],
    }]))
    main()
    result = json.loads(Path("completion/summary.json").read_text())
    assert result["decision"] == "NO-GO"
    assert result["executed"] == 0
    assert result["sources"]["parent workflow"]["state"] == "failure"
    assert "&lt;job&gt;" in Path("completion/Detailed_QA_Report.html").read_text()
    assert "'=fixture <job>" in Path("completion/Workflow_Job_Results.csv").read_text()
    assert not Path("completion/Test_Execution_Results.csv").exists()


def test_send_email_includes_valid_github_pages_links_and_rejects_untrusted_urls(tmp_path):
    summary, _ = aggregate({}, [], CONFIG)
    (tmp_path / "Test_Execution_Summary.html").write_text("<h1>Summary</h1>")
    email, _ = mail.build_message(
        summary,
        tmp_path,
        "qa@example.invalid",
        mail.addresses("one@example.invalid, two@example.invalid"),
        [],
        [],
        100_000,
        artifact_url="https://github.com/amitk432/AlgoTrade/actions/runs/42",
        pages_url="https://amitk432.github.io/AlgoTrade/",
    )
    html = BytesParser(policy=policy.default).parsebytes(email.as_bytes()).get_body(("html",)).get_content()
    assert email["To"] == "one@example.invalid, two@example.invalid"
    assert "https://amitk432.github.io/AlgoTrade/" in html
    assert "https://amitk432.github.io/AlgoTrade/allure/" in html
    assert "https://amitk432.github.io/AlgoTrade/playwright/" in html
    assert mail.trusted_link("javascript:alert(1)", allow_pages=True) == ""
    assert mail.trusted_link("http://amitk432.github.io/AlgoTrade/", allow_pages=True) == ""
    assert mail.trusted_link("https://evil.example/phish", allow_pages=True) == ""


def test_publish_pages_escapes_html_and_copies_available_reports(tmp_path):
    import json

    from publish_pages import publish_site

    reports = tmp_path / "reports"
    reports.mkdir()
    (reports / "Test_Execution_Summary.html").write_text("<p>exec</p>")
    (reports / "allure-html").mkdir()
    (reports / "allure-html" / "index.html").write_text("<h1>Allure</h1>")
    (reports / "playwright-html").mkdir()
    (reports / "playwright-html" / "index.html").write_text("<h1>Playwright</h1>")

    summary, _ = aggregate({}, [], CONFIG)
    summary["findings"] = ["<script>xss-check</script>"]
    summary["sha"] = "1234567abcdef"
    summary["run_id"] = "99"
    summary_file = reports / "summary.json"
    summary_file.write_text(json.dumps(summary))

    site = tmp_path / "_site"
    index = publish_site(
        summary_file,
        reports,
        site,
        repo="amitk432/AlgoTrade",
        run_id="99",
        sha="1234567abcdef",
        pages_url="https://amitk432.github.io/AlgoTrade/",
    )
    html = index.read_text()
    assert (site / ".nojekyll").is_file()
    assert (site / "latest" / "summary.json").is_file()
    assert (site / "allure" / "index.html").is_file()
    assert (site / "playwright" / "index.html").is_file()
    assert (site / "reports" / "Test_Execution_Summary.html").is_file()
    assert "&lt;script&gt;xss-check&lt;/script&gt;" in html
    assert "<script>xss-check</script>" not in html
    assert 'href="allure/index.html"' in html
    assert 'href="playwright/index.html"' in html


def test_security_summary_generates_html_and_junit(tmp_path):
    import json
    import xml.etree.ElementTree as ET

    from security_summary import build_security_report

    npm_path = tmp_path / "frontend.json"
    npm_path.write_text(json.dumps({"metadata": {"vulnerabilities": {"critical": 0, "high": 1, "moderate": 1, "low": 0}}, "vulnerabilities": {"react-router": {"severity": "high", "range": "6.0.0 - 7.18.2"}}}))
    trivy_path = tmp_path / "source.json"
    trivy_path.write_text(json.dumps([]))
    junit_path = tmp_path / "security-junit.xml"
    summary = build_security_report(None, None, npm_path, trivy_path, tmp_path / "sec", junit_path)
    assert summary["status"] == "passed"
    assert summary["advisory_count"] == 2
    assert (tmp_path / "sec" / "Security_Audit_Summary.html").is_file()
    root = ET.parse(junit_path).getroot()
    assert int(root.attrib["tests"]) == len(root.findall(".//testcase")) == 4


def test_glass_email_template_is_full_width_and_renders_infographics(tmp_path):
    import json

    summary, _ = aggregate({}, [], CONFIG)
    summary["sha"] = "e3e24c7890"
    summary["executed"] = 434
    summary["counts"]["passed"] = 434
    summary["pass_percent"] = 100.0
    summary["execution_percent"] = 100.0
    summary["grouped"] = {
        "browser": {"chromium": {"passed": 19, "failed": 0}, "webkit": {"passed": 19, "failed": 0}}
    }
    summary["sources"] = {
        "backend": {"state": "available", "counts": {"passed": 204}},
        "Job · Backend, DB, API & Backtest Matrix": {"state": "success"},
    }
    (tmp_path / "Test_Execution_Summary.html").write_text("<h1>Summary</h1>")
    (tmp_path / "security-summary.json").write_text(json.dumps({
        "status": "passed", "trivy_secrets": 0, "trivy_misconfigurations": 0,
        "npm_vulnerabilities": {"critical": 0}, "advisory_count": 2,
    }))
    email, _ = mail.build_message(
        summary,
        tmp_path,
        "qa@example.invalid",
        ["to@example.invalid"],
        [],
        [],
        500_000,
        artifact_url="https://github.com/amitk432/AlgoTrade/actions/runs/50",
        pages_url="https://amitk432.github.io/AlgoTrade/",
    )
    html = BytesParser(policy=policy.default).parsebytes(email.as_bytes()).get_body(("html",)).get_content()
    assert "max-width:680px" not in html
    assert "Cross-Browser Matrix (2 Projects)" in html
    assert "Security &amp; Packaging Posture" in html
    assert "GitHub Actions Jobs (1)" in html
    assert "width=\"100%\"" in html
