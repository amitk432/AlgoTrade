import fs from "node:fs";
import path from "node:path";
import { AUTOMATION_ROOT, REPO_ROOT } from "../src/core/environmentGuard";
import { escapeHtml, trustedHttpsUrl } from "./sanitizeArtifacts";
import { parseJobsJson } from "./generateSummary";

const REPORT_FILES = [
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
];

const CHART_FILES: [string, string][] = [
  ["distribution.png", "Overall Test Result Distribution"],
  ["modules.png", "Test Results by Module"],
  ["suites.png", "Test Results by Suite"],
];

function copyDirRecursive(src: string, dst: string): boolean {
  if (!fs.existsSync(src) || fs.lstatSync(src).isSymbolicLink() || !fs.statSync(src).isDirectory()) return false;
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true, dereference: false });
  return true;
}

function copyFileSafe(src: string, dst: string): boolean {
  if (!fs.existsSync(src) || fs.lstatSync(src).isSymbolicLink() || !fs.statSync(src).isFile()) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}

function pill(state: string): string {
  const low = state.toLowerCase();
  const cls =
    ["available", "passed", "success", "go"].includes(low)
      ? "pill-pass"
      : ["failed", "failure", "no-go", "timed_out"].includes(low)
        ? "pill-fail"
        : "pill-warn";
  return `<span class="pill ${cls}">${escapeHtml(state)}</span>`;
}

function breakdownTable(groups: Record<string, Record<string, number>>): string {
  const keys = Object.keys(groups).sort();
  if (keys.length === 0) return "<p>No breakdown records collected in this run.</p>";
  const rows = keys
    .map((name) => {
      const c = groups[name] ?? {};
      const passed = Number(c.passed ?? 0);
      const failed = Number(c.failed ?? 0);
      const other = Number(c.skipped ?? 0) + Number(c.flaky ?? 0) + Number(c.blocked ?? 0);
      return `<tr><td>${escapeHtml(name)}</td><td class="num">${passed}</td><td class="num">${failed}</td><td class="num">${other}</td></tr>`;
    })
    .join("");
  return `<table><thead><tr><th>Name</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Other</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function substituteTemplate(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\$([a-z_][a-z0-9_]*)/g, (m, key) => (key in vars ? vars[key] : m));
}

export function preparePagesSite(opts: {
  reportsDir?: string;
  outputDir?: string;
  docsDir?: string;
  matrixDir?: string;
  jobsJson?: string;
  repo?: string;
  runId?: string;
  runAttempt?: string;
  sha?: string;
  branch?: string;
  pagesUrl?: string;
} = {}): string {
  const reportsDir = opts.reportsDir ?? path.join(AUTOMATION_ROOT, "reports");
  const outputDir = opts.outputDir ?? path.join(reportsDir, "pages-site");
  const docsDir = opts.docsDir ?? path.join(REPO_ROOT, "docs", "testing");
  const matrixDir = opts.matrixDir ?? path.join(AUTOMATION_ROOT, "backtest-matrix", "manifests");
  const summaryPath = path.join(reportsDir, "summary.json");
  if (!fs.existsSync(summaryPath)) {
    throw new Error(`Missing summary.json at ${summaryPath}`);
  }

  const summary = JSON.parse(fs.readFileSync(summaryPath, "utf8")) as Record<string, unknown>;
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, ".nojekyll"), "", "utf8");

  const cleanPages = trustedHttpsUrl(opts.pagesUrl || process.env.QA_REPORT_PAGES_URL || "", true);
  if (cleanPages && !summary.pages_url) summary.pages_url = cleanPages;
  fs.writeFileSync(path.join(outputDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  fs.mkdirSync(path.join(outputDir, "latest"), { recursive: true });
  fs.writeFileSync(path.join(outputDir, "latest", "summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  const hasAllure =
    copyDirRecursive(path.join(reportsDir, "allure-html"), path.join(outputDir, "allure")) ||
    copyDirRecursive(path.join(reportsDir, "allure-report"), path.join(outputDir, "allure"));
  const hasPlaywright = copyDirRecursive(path.join(reportsDir, "playwright-html"), path.join(outputDir, "playwright"));
  copyDirRecursive(path.join(reportsDir, "security"), path.join(outputDir, "security"));

  const reportsOut = path.join(outputDir, "reports");
  const customOut = path.join(outputDir, "custom");
  fs.mkdirSync(reportsOut, { recursive: true });
  fs.mkdirSync(customOut, { recursive: true });
  const copiedReports = new Set<string>();
  for (const folder of [reportsDir, path.join(reportsDir, "security"), docsDir, matrixDir]) {
    if (!fs.existsSync(folder)) continue;
    for (const filename of REPORT_FILES) {
      if (!copiedReports.has(filename) && copyFileSafe(path.join(folder, filename), path.join(reportsOut, filename))) {
        copyFileSafe(path.join(folder, filename), path.join(customOut, filename));
        copiedReports.add(filename);
      }
    }
  }
  if (!copiedReports.has("Backtest_Matrix_Summary.html") && copiedReports.has("backtest_matrix_summary.html")) {
    copyFileSafe(path.join(reportsOut, "backtest_matrix_summary.html"), path.join(reportsOut, "Backtest_Matrix_Summary.html"));
    copyFileSafe(path.join(customOut, "backtest_matrix_summary.html"), path.join(customOut, "Backtest_Matrix_Summary.html"));
    copiedReports.add("Backtest_Matrix_Summary.html");
  }

  const chartsOut = path.join(outputDir, "charts");
  const customChartsOut = path.join(customOut, "charts");
  const chartsHtml: string[] = [];
  for (const [filename, alt] of CHART_FILES) {
    const srcCandidate = fs.existsSync(path.join(reportsDir, filename))
      ? path.join(reportsDir, filename)
      : path.join(reportsDir, "charts", filename);
    if (copyFileSafe(srcCandidate, path.join(chartsOut, filename))) {
      copyFileSafe(srcCandidate, path.join(customChartsOut, filename));
      chartsHtml.push(`<div class="chart-box"><img src="charts/${escapeHtml(filename)}" alt="${escapeHtml(alt)}"></div>`);
    }
  }
  const chartsSection = chartsHtml.length > 0 ? `<h2>Visual Analytics</h2><section class="charts">${chartsHtml.join("")}</section>` : "";

  const cardsSpec: [string, string, string, boolean][] = [
    ["Custom QA Report", "Dedicated AlgoTrade Glass report portal with KPIs, charts, suites, jobs & downloads.", "custom/index.html", true],
    ["Allure Test Report", "Dedicated interactive Allure dashboard with suites, retries, steps & trend history.", "allure/index.html", hasAllure],
    ["Playwright Cross-Browser UI", "Chromium, Firefox, WebKit & mobile viewports E2E, responsive, and a11y evidence.", "playwright/index.html", hasPlaywright],
    ["Executive QA Summary", "Quality gate decision, source completeness, and pass rate calculations.", "reports/Test_Execution_Summary.html", copiedReports.has("Test_Execution_Summary.html")],
    ["Detailed Workflow Jobs Report", "Per-job execution breakdown from the GitHub Actions pipeline.", "reports/Detailed_QA_Report.html", copiedReports.has("Detailed_QA_Report.html")],
    ["Financial & Protection Report", "Decimal finance, fee oracles, and balance protection validation.", "reports/Financial_Validation_Report.html", copiedReports.has("Financial_Validation_Report.html")],
    ["Security & Dependency Audit", "Trivy secrets/misconfig, pip-audit, and npm audit findings.", "reports/Security_Audit_Summary.html", copiedReports.has("Security_Audit_Summary.html")],
    ["Backtest Matrix (4,032 Cases)", "Parameter schema coverage and preview campaign validation report.", "reports/Backtest_Matrix_Summary.html", copiedReports.has("Backtest_Matrix_Summary.html")],
    ["Requirements Traceability Matrix", "PRD functional/NFR requirements mapped to automated test cases.", "reports/REQUIREMENTS_TRACEABILITY_MATRIX.html", copiedReports.has("REQUIREMENTS_TRACEABILITY_MATRIX.html")],
    ["API Endpoint Inventory", "FastAPI OpenAPI endpoints verified against authentication policies.", "reports/API_ENDPOINT_INVENTORY.html", copiedReports.has("API_ENDPOINT_INVENTORY.html")],
    ["Master Test Case Catalog", "Full discovered test inventory across pytest, Playwright, and node:test.", "reports/MASTER_TEST_CASE_CATALOG.html", copiedReports.has("MASTER_TEST_CASE_CATALOG.html")],
  ];

  const reportCards = cardsSpec
    .map(([title, desc, href, exists]) => {
      const action = exists
        ? `<a class="card-link" href="${escapeHtml(href)}">Open Report &rarr;</a>`
        : `<span class="card-muted">Not generated in this run</span>`;
      return `<article class="card"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(desc)}</p>${action}</article>`;
    })
    .join("");

  const downloads = [
    ["summary.json", "summary.json"],
    ["Test Results CSV", "reports/Test_Execution_Results.csv"],
    ["Job Results CSV", "reports/Workflow_Job_Results.csv"],
    ["Sanitized JUnit ZIP", "reports/JUnit_Results.zip"],
    ["Traceability CSV", "reports/REQUIREMENTS_TRACEABILITY_MATRIX.csv"],
    ["API Inventory CSV", "reports/API_ENDPOINT_INVENTORY.csv"],
  ]
    .filter(([, href]) => fs.existsSync(path.join(outputDir, href)))
    .map(([lbl, href]) => `<a href="${escapeHtml(href)}">${escapeHtml(lbl)}</a>`)
    .join("");

  const decision = String(summary.decision || "INCOMPLETE");
  const styleMap: Record<string, [string, string]> = {
    GO: ["PASS", "#117456"],
    "NO-GO": ["FAIL", "#a52a3b"],
    INCOMPLETE: ["PARTIAL", "#965809"],
  };
  const [decisionLabel, accent] = styleMap[decision] ?? ["PARTIAL", "#965809"];
  const counts = (summary.counts ?? {}) as Record<string, number>;
  const repo = opts.repo || process.env.GITHUB_REPOSITORY || "";
  const sha = (opts.sha || String(summary.sha || "")).slice(0, 40);
  const runId = opts.runId || String(summary.run_id || "local");
  const shortSha = sha.slice(0, 7) || "local";
  const commitHtml =
    repo && sha && sha !== "local"
      ? `<a href="https://github.com/${escapeHtml(repo)}/commit/${escapeHtml(sha)}"><code>${escapeHtml(shortSha)}</code></a>`
      : `<code>${escapeHtml(shortSha)}</code>`;
  const runHtml =
    repo && /^\d+$/.test(runId)
      ? `<a href="https://github.com/${escapeHtml(repo)}/actions/runs/${escapeHtml(runId)}">#${escapeHtml(runId)}</a>`
      : `#${escapeHtml(runId)}`;

  const now = new Date();
  const istStr = now.toLocaleString("en-IN", { timeZone: process.env.QA_REPORT_TIMEZONE || "Asia/Kolkata", hour12: false, timeZoneName: "short" });
  const utcStr = `${now.toISOString().replace("T", " ").slice(0, 19)} UTC`;
  const grouped = (summary.grouped ?? {}) as Record<string, Record<string, Record<string, number>>>;
  const sourcesObj = (summary.sources ?? {}) as Record<string, { state?: string; counts?: Record<string, number> }>;
  const sourcesTable = Object.keys(sourcesObj).length
    ? `<table><thead><tr><th>Source</th><th>State</th><th>Counts</th></tr></thead><tbody>${Object.entries(sourcesObj)
        .map(([n, m]) => {
          const detail = m.counts ? Object.entries(m.counts).map(([k, v]) => `${k}: ${v}`).join(", ") : "—";
          return `<tr><td>${escapeHtml(n)}</td><td>${pill(String(m.state ?? "unknown"))}</td><td>${escapeHtml(detail)}</td></tr>`;
        })
        .join("")}</tbody></table>`
    : "<p>No test sources recorded.</p>";

  const jobs = parseJobsJson(opts.jobsJson);
  const jobsTable = jobs.length
    ? `<table><thead><tr><th>Job</th><th>Status</th></tr></thead><tbody>${jobs
        .map((j) => `<tr><td>${escapeHtml(j.name)}</td><td>${pill(j.conclusion)}</td></tr>`)
        .join("")}</tbody></table>`
    : "<p>Job metadata is available on the GitHub Actions run page.</p>";

  const findings = (summary.findings as string[] | undefined) ?? [];
  const tpl = fs.readFileSync(path.join(AUTOMATION_ROOT, "reporting", "templates", "pages_index.html"), "utf8");
  const rendered = substituteTemplate(tpl, {
    accent,
    decision: escapeHtml(decision),
    decision_label: escapeHtml(decisionLabel),
    branch: escapeHtml(String(summary.branch || opts.branch || "main")),
    commit_html: commitHtml,
    run_html: runHtml,
    attempt: escapeHtml(String(opts.runAttempt || summary.run_attempt || "1")),
    timestamp_ist: escapeHtml(istStr),
    timestamp_utc: escapeHtml(utcStr),
    executed: escapeHtml(String(summary.executed ?? 0)),
    passed: escapeHtml(String(counts.passed ?? 0)),
    failed: escapeHtml(String(counts.failed ?? 0)),
    flaky: escapeHtml(String(counts.flaky ?? 0)),
    skipped: escapeHtml(String(counts.skipped ?? 0)),
    pass_rate: summary.pass_percent != null ? `${summary.pass_percent}%` : "Unavailable",
    completion: summary.execution_percent != null ? `${summary.execution_percent}%` : "Unavailable",
    report_cards: reportCards,
    charts_section: chartsSection,
    browser_table: breakdownTable(grouped.browser ?? {}),
    module_table: breakdownTable(grouped.module ?? {}),
    sources_table: sourcesTable,
    jobs_table: jobsTable,
    findings_html: escapeHtml(findings.join(" · ") || "All quality gates and suite assertions passed."),
    downloads_html: downloads || "<span class='card-muted'>No downloadable files available.</span>",
  });

  const indexPath = path.join(outputDir, "index.html");
  fs.writeFileSync(indexPath, rendered, "utf8");

  // Also write dedicated standalone Custom QA Report at /custom/index.html with self-contained relative links
  const customCardsSpec: [string, string, string, boolean][] = [
    ["Switch to Allure Report", "Open the dedicated interactive Allure dashboard (separate report deployment).", "../allure/index.html", hasAllure],
    ["Switch to Playwright Report", "Open merged cross-browser Playwright HTML report.", "../playwright/index.html", hasPlaywright],
    ["Executive QA Summary", "Quality gate decision, source completeness, and pass rate calculations.", "Test_Execution_Summary.html", copiedReports.has("Test_Execution_Summary.html")],
    ["Detailed Workflow Jobs Report", "Per-job execution breakdown from the GitHub Actions pipeline.", "Detailed_QA_Report.html", copiedReports.has("Detailed_QA_Report.html")],
    ["Financial & Protection Report", "Decimal finance, fee oracles, and balance protection validation.", "Financial_Validation_Report.html", copiedReports.has("Financial_Validation_Report.html")],
    ["Security & Dependency Audit", "Trivy secrets/misconfig, pip-audit, and npm audit findings.", "Security_Audit_Summary.html", copiedReports.has("Security_Audit_Summary.html")],
    ["Backtest Matrix (4,032 Cases)", "Parameter schema coverage and preview campaign validation report.", "Backtest_Matrix_Summary.html", copiedReports.has("Backtest_Matrix_Summary.html")],
    ["Requirements Traceability Matrix", "PRD functional/NFR requirements mapped to automated test cases.", "REQUIREMENTS_TRACEABILITY_MATRIX.html", copiedReports.has("REQUIREMENTS_TRACEABILITY_MATRIX.html")],
    ["API Endpoint Inventory", "FastAPI OpenAPI endpoints verified against authentication policies.", "API_ENDPOINT_INVENTORY.html", copiedReports.has("API_ENDPOINT_INVENTORY.html")],
    ["Master Test Case Catalog", "Full discovered test inventory across pytest, Playwright, and node:test.", "MASTER_TEST_CASE_CATALOG.html", copiedReports.has("MASTER_TEST_CASE_CATALOG.html")],
  ];
  const customCardsHtml = customCardsSpec
    .map(([title, desc, href, exists]) => {
      const action = exists
        ? `<a class="card-link" href="${escapeHtml(href)}">Open Report &rarr;</a>`
        : `<span class="card-muted">Not generated in this run</span>`;
      return `<article class="card"><strong>${escapeHtml(title)}</strong><p>${escapeHtml(desc)}</p>${action}</article>`;
    })
    .join("");
  const customDownloads = [
    ["summary.json", "../summary.json"],
    ["Test Results CSV", "Test_Execution_Results.csv"],
    ["Job Results CSV", "Workflow_Job_Results.csv"],
    ["Sanitized JUnit ZIP", "JUnit_Results.zip"],
    ["Traceability CSV", "REQUIREMENTS_TRACEABILITY_MATRIX.csv"],
    ["API Inventory CSV", "API_ENDPOINT_INVENTORY.csv"],
  ]
    .filter(([, href]) => fs.existsSync(path.join(customOut, href)))
    .map(([lbl, href]) => `<a href="${escapeHtml(href)}">${escapeHtml(lbl)}</a>`)
    .join("");
  const customRendered = substituteTemplate(tpl, {
    accent,
    decision: escapeHtml(decision),
    decision_label: escapeHtml(decisionLabel),
    branch: escapeHtml(String(summary.branch || opts.branch || "main")),
    commit_html: commitHtml,
    run_html: runHtml,
    attempt: escapeHtml(String(opts.runAttempt || summary.run_attempt || "1")),
    timestamp_ist: escapeHtml(istStr),
    timestamp_utc: escapeHtml(utcStr),
    executed: escapeHtml(String(summary.executed ?? 0)),
    passed: escapeHtml(String(counts.passed ?? 0)),
    failed: escapeHtml(String(counts.failed ?? 0)),
    flaky: escapeHtml(String(counts.flaky ?? 0)),
    skipped: escapeHtml(String(counts.skipped ?? 0)),
    pass_rate: summary.pass_percent != null ? `${summary.pass_percent}%` : "Unavailable",
    completion: summary.execution_percent != null ? `${summary.execution_percent}%` : "Unavailable",
    report_cards: customCardsHtml,
    charts_section: chartsSection,
    browser_table: breakdownTable(grouped.browser ?? {}),
    module_table: breakdownTable(grouped.module ?? {}),
    sources_table: sourcesTable,
    jobs_table: jobsTable,
    findings_html: escapeHtml(findings.join(" · ") || "All quality gates and suite assertions passed."),
    downloads_html: customDownloads || "<span class='card-muted'>No downloadable files available.</span>",
  }).replace("Live Mainline CI/CD QA Portal", "Custom QA Report (Dedicated)");
  fs.writeFileSync(path.join(customOut, "index.html"), customRendered, "utf8");

  return indexPath;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const arg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const out = preparePagesSite({
    reportsDir: arg("--reports-dir"),
    outputDir: arg("--output"),
    jobsJson: arg("--jobs-json"),
  });
  console.log(`Prepared GitHub Pages QA Portal at ${out}`);
}
