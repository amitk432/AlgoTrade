"""Generate source, contract, test and requirement evidence from the repository."""
from __future__ import annotations

import argparse
import ast
import csv
import hashlib
import json
import os
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from html import escape
from pathlib import Path

QA = Path(__file__).resolve().parents[1]
ROOT = QA.parent
DOCS = ROOT / "docs/testing"
sys.path.insert(0, str(ROOT / "backend"))
os.environ.update(DATABASE_URL="sqlite+aiosqlite:///:memory:", API_TOKEN="qa-inventory", DIRECT_URL="")

from app.main import app  # noqa: E402

METHODS = {"get", "post", "put", "patch", "delete", "head", "options"}


def table_file(name, headings, rows):
    with (DOCS / f"{name}.csv").open("w", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(headings)
        writer.writerows(rows)
    header = "".join(f'<th scope="col">{escape(str(cell))}</th>' for cell in headings)
    body = "\n".join("<tr>" + "".join(f"<td>{escape(str(cell))}</td>" for cell in row) + "</tr>" for row in rows)
    (DOCS / f"{name}.html").write_text(
        f"<!doctype html><html lang='en'><meta charset='utf-8'><title>{name}</title>"
        f"<style>body{{font:15px system-ui;margin:2rem}}table{{border-collapse:collapse}}"
        f"th,td{{padding:.45rem;text-align:left;border:1px solid #c5d0dd}}th{{background:#14283c;color:white}}</style>"
        f"<h1>{name.replace('_', ' ').title()}</h1><table><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table></html>\n"
    )


def source_inventory():
    app_source = (ROOT / "frontend/src/App.tsx").read_text()
    paths = re.findall(r'<Route\s+path="([^"]+)"', app_source)
    if 'location.pathname === "/auth/google/callback"' in app_source:
        paths.append("/auth/google/callback (top-level callback)")
    packages = []
    for dirname in ("frontend/src/pages", "frontend/src/components", "frontend/src/api", "backend/app/routes",
                    "backend/app/backtesting", "backend/app/services", "backend/app/workers", "backend/app/integrations",
                    "backend/app/schemas", "backend/app/strategies", "backend/app/repositories"):
        names = sorted(str(p.relative_to(ROOT / dirname)) for p in (ROOT / dirname).rglob("*")
                       if p.suffix in {".py", ".tsx", ".ts"} and p.name != "__init__.py")
        packages.append(f"| `{dirname}` | {len(names)} | {', '.join(names)} |")
    tables = []
    for path in sorted((ROOT / "backend/app/models").glob("*.py")):
        for item in ast.walk(ast.parse(path.read_text())):
            if isinstance(item, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "__tablename__" for t in item.targets):
                tables.append(ast.literal_eval(item.value))
    migrations = sorted(p.name for p in (ROOT / "backend/alembic/versions").glob("*.py"))
    router_operations = [
        (method.upper(), path, spec.get("operationId", ""), "Bearer" if spec.get("security") else "Public",
         ", ".join(spec["responses"]))
        for path, operations in sorted(app.openapi()["paths"].items())
        for method, spec in sorted(operations.items()) if method in METHODS
    ]
    table_file("API_ENDPOINT_INVENTORY", ("Method", "Path", "Operation", "Authentication", "Documented statuses"),
               router_operations)
    (DOCS / "SOURCE_INVENTORY.md").write_text(
        "# Generated source inventory\n\n"
        + f"React route declarations including the fallback ({len(paths)})\n\n"
        + "\n".join(f"- `{path}`" for path in paths)
        + "\n\n| Path | Files | Modules |\n|---|---:|---|\n" + "\n".join(packages)
        + f"\n\n## Persistence\n\nCurrent ORM tables ({len(tables)})\n\n"
        + "\n".join(f"- `{table}`" for table in sorted(tables))
        + f"\n\nAlembic revisions ({len(migrations)})\n\n"
        + "\n".join(f"- `{name}`" for name in migrations)
        + f"\n\nFastAPI OpenAPI methods ({len(router_operations)}) are listed in [API endpoint inventory](API_ENDPOINT_INVENTORY.html). "
          "FastAPI framework routes also serve `/openapi.json`, `/docs`, `/docs/oauth2-redirect` and `/redoc`.\n"
    )
    return router_operations


def coverage(operations, api_report, output):
    observed = defaultdict(set)
    if api_report.is_file():
        for test in ET.parse(api_report).getroot().iter("testcase"):
            if any(test.find(status) is not None for status in ("error", "failure", "skipped")):
                continue
            for prop in test.findall("./properties/property[@name='http_operation']"):
                method, path, status = prop.attrib["value"].split()
                observed[method, path].add(int(status))
    rows = []
    for method, path, _, _, _ in operations:
        statuses = observed[method, path]
        rows.append({
            "method": method, "path": path, "observed_statuses": sorted(statuses),
            "positive": any(200 <= status < 400 for status in statuses),
            "negative": any(400 <= status < 500 for status in statuses),
            "permission": bool(statuses & {401, 403}),
        })
    output.mkdir(parents=True, exist_ok=True)
    (output / "api-endpoint-coverage.json").write_text(json.dumps(rows, indent=2) + "\n")
    return {key: sum(bool(row[key]) for row in rows) for key in ("observed_statuses", "positive", "negative", "permission")}


def collect_pytest(directory, *selectors):
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "--collect-only", *selectors],
        cwd=ROOT / directory, check=True, capture_output=True, text=True,
    )
    for line in result.stdout.splitlines():
        if re.match(r"(?:tests|reporting/tests)/.*\.py::", line):
            yield str(Path(directory) / line)


def catalog():
    for directory, selectors in [
        ("backend", []), ("automation-testing/api", []), ("automation-testing", ["reporting/tests"]),
    ]:
        for node in collect_pytest(directory, *selectors):
            file, name = node.split("::", 1)
            yield file, name, "pytest"
    ui = subprocess.run(
        ["npm", "exec", "--", "playwright", "test", "--list", "--project=chromium"],
        cwd=QA / "ui", check=True, capture_output=True, text=True, env={**os.environ, "QA_VISUAL": "1"},
    )
    for line in ui.stdout.splitlines():
        item = re.match(r"\s*\[chromium\] › (.+?\.ts):\d+:\d+ › (.+)", line)
        if item:
            yield "automation-testing/ui/tests/" + item[1], item[2], "playwright"
    for path in sorted((ROOT / "frontend/tests").glob("*.test.ts")):
        for name in re.findall(r'\btest\("([^"]+)"', path.read_text()):
            yield str(path.relative_to(ROOT)), name, "node:test"


def traceability():
    requirements = json.loads((QA / "config/requirements.json").read_text())
    prd = (ROOT / "PRD.md").read_text()
    titles = dict(re.findall(r"\*\*((?:FR|NFR)-[\d.]+) ([^:*\n]+)", prd))
    missing = set(titles) - set(requirements)
    if missing:
        raise ValueError(f"Requirements need explicit mapping: {sorted(missing)}")
    rows = []
    links = defaultdict(list)
    for file, scenario, framework in catalog():
        digest = hashlib.sha256(f"{file}::{scenario}".encode()).hexdigest()[:12]
        case = re.search(r"\bTC-[A-Z0-9-]+\b", scenario)
        identity = (case[0] if case else "TC-SRC") + "-" + digest
        mapped = [key for key, (_, pattern, _) in requirements.items()
                  if pattern and re.search(pattern, f"{file}::{scenario}", re.I)]
        module = requirements[mapped[0]][0] if mapped else "unmapped"
        rows.append([identity, module, scenario, framework, file, ", ".join(mapped), "collected"])
        for req in mapped:
            links[req].append((identity, scenario, file))
    trace = []
    for req, (module, _, gap) in requirements.items():
        cases = links[req]
        state = "Deprecated" if module == "legacy" else "Partial" if cases else "Uncovered"
        risk = "P0" if module in {"algos", "protection", "security", "financial", "auth"} else "P1"
        for identity, scenario, file in cases or [("", "", "")]:
            trace.append([req, module, titles.get(req, req), risk, identity, scenario, state, file, gap])
    table_file("MASTER_TEST_CASE_CATALOG", ("Case ID", "Module", "Scenario", "Runner", "Implementation",
                                           "Candidate requirements", "Discovery status"), rows)
    table_file("REQUIREMENTS_TRACEABILITY_MATRIX", ("Requirement", "Module", "Description", "Risk",
                                                   "Case ID", "Scenario", "Automation", "Implementation", "Known gaps"), trace)
    return requirements, rows, links


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--api-report", type=Path, default=QA / "reports/api-junit.xml")
    parser.add_argument("--output", type=Path, default=QA / "reports")
    args = parser.parse_args()
    operations = source_inventory()
    counts = coverage(operations, args.api_report, args.output)
    requirements, rows, links = traceability()
    by_module = defaultdict(lambda: [0, 0, set()])
    for req, (module, _, _) in requirements.items():
        by_module[module][0] += 1
        if links[req]:
            by_module[module][1] += 1
            by_module[module][2].update(case[0] for case in links[req])
    data = [
        "# Automation coverage", "", f"Collected {len(rows)} cases across Python, Playwright Chromium and Node.",
        f"Candidate case links exist for {sum(bool(value) for value in links.values())} of {len(requirements)} tracked requirement rows.",
        "A link establishes partial coverage only. The catalog uses source matches for legacy cases and explicit scenario IDs where available.",
        "", "## API observations from passing API tests", "",
        f"- Operations inventoried from the application OpenAPI document — {len(operations)}.",
        f"- Operations observed — {counts['observed_statuses']}.",
        f"- Positive — {counts['positive']}.",
        f"- Negative — {counts['negative']}.",
        f"- Permission rejection — {counts['permission']}.",
        "- Observations count exercised HTTP paths and statuses. Complete response schema and permission coverage is open.",
        "", "| Module | Requirements | With candidate tests | Linked cases |", "|---|---:|---:|---:|",
    ]
    data.extend(f"| {mod} | {total} | {covered} | {len(cases)} |"
                for mod, (total, covered, cases) in sorted(by_module.items()))
    (DOCS / "AUTOMATION_COVERAGE_REPORT.md").write_text("\n".join(data) + "\n")


if __name__ == "__main__":
    main()
