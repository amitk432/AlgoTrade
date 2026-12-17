"""Summarize pip-audit, npm audit, and Trivy outputs for QA reporting and GitHub Pages."""
from __future__ import annotations

import argparse
import json
import xml.etree.ElementTree as ET
from html import escape
from pathlib import Path

SEVERITIES = ("CRITICAL", "HIGH", "MEDIUM", "MODERATE", "LOW")


def _load_json(path: Path | None):
    if path is None or not path.is_file() or path.is_symlink():
        return None
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def _parse_pip_audit(data) -> dict:
    vulns = []
    if isinstance(data, dict):
        for dep in data.get("dependencies", []):
            for v in dep.get("vulns", []):
                vulns.append({"package": dep.get("name", ""), "version": dep.get("version", ""), "id": v.get("id", ""), "fix": ", ".join(v.get("fix_versions", []))})
    return {"count": len(vulns), "items": vulns[:50]}


def _parse_npm_audit(data) -> dict:
    meta = (data or {}).get("metadata", {}).get("vulnerabilities", {}) if isinstance(data, dict) else {}
    advisories = []
    if isinstance(data, dict):
        for name, info in (data.get("vulnerabilities") or {}).items():
            if isinstance(info, dict):
                advisories.append({"package": name, "severity": str(info.get("severity", "unknown")).upper(), "range": str(info.get("range", ""))})
    return {
        "critical": int(meta.get("critical", 0)),
        "high": int(meta.get("high", 0)),
        "moderate": int(meta.get("moderate", 0)),
        "low": int(meta.get("low", 0)),
        "items": advisories[:50],
    }


def _parse_trivy(data) -> dict:
    items = data if isinstance(data, list) else []
    secrets = [item for item in items if item.get("category") == "Secrets"]
    misconfigs = [item for item in items if item.get("category") == "Misconfigurations"]
    return {"secrets": len(secrets), "misconfigurations": len(misconfigs), "items": items[:50]}


def build_security_report(
    pip_backend: Path | None,
    pip_qa: Path | None,
    npm_frontend: Path | None,
    trivy_source: Path | None,
    output_dir: Path,
    junit_path: Path | None = None,
) -> dict:
    """Create security-summary.json, Security_Audit_Summary.html, and optional JUnit XML."""
    pip_be = _parse_pip_audit(_load_json(pip_backend))
    pip_auto = _parse_pip_audit(_load_json(pip_qa))
    npm = _parse_npm_audit(_load_json(npm_frontend))
    trivy = _parse_trivy(_load_json(trivy_source))

    blocking_count = npm["critical"] + trivy["secrets"] + trivy["misconfigurations"]
    advisory_count = pip_be["count"] + pip_auto["count"] + npm["high"] + npm["moderate"]
    summary = {
        "status": "failed" if blocking_count else "passed",
        "blocking_count": blocking_count,
        "advisory_count": advisory_count,
        "pip_backend_vulns": pip_be["count"],
        "pip_qa_vulns": pip_auto["count"],
        "npm_vulnerabilities": {k: npm[k] for k in ("critical", "high", "moderate", "low")},
        "trivy_secrets": trivy["secrets"],
        "trivy_misconfigurations": trivy["misconfigurations"],
        "items": {
            "pip_backend": pip_be["items"],
            "pip_qa": pip_auto["items"],
            "npm": npm["items"],
            "trivy": trivy["items"],
        },
    }

    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "security-summary.json").write_text(json.dumps(summary, indent=2) + "\n")

    rows = [
        ("Python backend dependencies (pip-audit)", f"{pip_be['count']} advisories"),
        ("Python QA dependencies (pip-audit)", f"{pip_auto['count']} advisories"),
        (
            "Frontend Node dependencies (npm audit --omit=dev)",
            f"{npm['critical']} critical, {npm['high']} high, {npm['moderate']} moderate, {npm['low']} low",
        ),
        ("Repository secret scan (Trivy)", f"{trivy['secrets']} secret findings"),
        ("Infrastructure/manifest scan (Trivy)", f"{trivy['misconfigurations']} high/critical misconfigurations"),
    ]
    summary_rows = "".join(f"<tr><th scope='row'>{escape(k)}</th><td>{escape(v)}</td></tr>" for k, v in rows)

    detail_rows = []
    for item in pip_be["items"] + pip_auto["items"]:
        detail_rows.append(("Python", item["package"], item["id"], f"fix: {item['fix'] or 'none'}"))
    for item in npm["items"]:
        detail_rows.append(("Node", item["package"], item["severity"], item["range"]))
    for item in trivy["items"]:
        detail_rows.append(("Trivy", str(item.get("target", "")), str(item.get("severity", "")), str(item.get("rule", ""))))

    details_html = (
        "<table><thead><tr><th>Ecosystem</th><th>Target / Package</th><th>Finding</th><th>Detail</th></tr></thead><tbody>"
        + "".join(
            "<tr>" + "".join(f"<td>{escape(str(cell))}</td>" for cell in row) + "</tr>"
            for row in detail_rows
        )
        + "</tbody></table>"
        if detail_rows
        else "<p>No dependency or secret findings recorded.</p>"
    )

    (output_dir / "Security_Audit_Summary.html").write_text(
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        "<title>Delta Research · Security Audit Summary</title>"
        "<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:2rem auto;padding:0 1rem;color:#14283c}"
        "table{width:100%;border-collapse:collapse;margin:1rem 0}th,td{padding:.55rem .7rem;border:1px solid #cbd5e1;text-align:left}"
        "thead th{background:#14283c;color:#fff}tbody th{background:#f1f5f9;width:45%}"
        ".badge{display:inline-block;padding:.25rem .65rem;border-radius:999px;font-weight:600;color:#fff}"
        ".passed{background:#117456}.failed{background:#a52a3b}</style></head><body>"
        f"<h1>Security &amp; Dependency Audit <span class='badge {escape(summary['status'])}'>{escape(summary['status'].upper())}</span></h1>"
        f"<p>Blocking secrets/critical findings: <strong>{blocking_count}</strong> · Dependency advisories: <strong>{advisory_count}</strong></p>"
        f"<table><tbody>{summary_rows}</tbody></table>"
        f"<h2>Findings Breakdown</h2>{details_html}</body></html>\n"
    )

    if junit_path is not None:
        junit_path.parent.mkdir(parents=True, exist_ok=True)
        checks = [
            ("security.trivy.secrets", trivy["secrets"] > 0, f"{trivy['secrets']} secret findings"),
            ("security.trivy.misconfig", trivy["misconfigurations"] > 0, f"{trivy['misconfigurations']} misconfiguration findings"),
            ("security.npm.critical", npm["critical"] > 0, f"{npm['critical']} critical npm vulnerabilities"),
            ("security.pip.audit", False, f"{pip_be['count'] + pip_auto['count']} pip advisories"),
        ]
        suite = ET.Element("testsuite", name="security", tests=str(len(checks)))
        for name, failed, msg in checks:
            case = ET.SubElement(suite, "testcase", classname="security.audit", name=name, time="0.1")
            props = ET.SubElement(case, "properties")
            ET.SubElement(props, "property", name="suites", value="security")
            if failed:
                ET.SubElement(case, "failure", message=msg)
        junit_path.write_text(ET.tostring(suite, encoding="unicode"))

    return summary


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pip-backend", type=Path)
    parser.add_argument("--pip-qa", type=Path)
    parser.add_argument("--npm-frontend", type=Path)
    parser.add_argument("--trivy", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--junit", type=Path)
    args = parser.parse_args()
    summary = build_security_report(args.pip_backend, args.pip_qa, args.npm_frontend, args.trivy, args.output, args.junit)
    print(json.dumps({"status": summary["status"], "blocking": summary["blocking_count"], "advisories": summary["advisory_count"]}))
    return int(summary["blocking_count"] > 0)


if __name__ == "__main__":
    raise SystemExit(main())
