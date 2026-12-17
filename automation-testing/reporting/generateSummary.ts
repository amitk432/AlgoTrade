import fs from "node:fs";
import path from "node:path";
import type { ConsolidatedReportData } from "./aggregateResults";
import type { GeneratedCharts } from "./generateCharts";
import { escapeHtml, safeCsvCell } from "./sanitizeArtifacts";

export interface JobEntry {
  name: string;
  conclusion: string;
}

export function parseJobsJson(jobsJsonPath?: string): JobEntry[] {
  if (!jobsJsonPath || !fs.existsSync(jobsJsonPath)) return [];
  try {
    const pages = JSON.parse(fs.readFileSync(jobsJsonPath, "utf8")) as { jobs?: { name?: string; conclusion?: string; status?: string }[] }[];
    if (!Array.isArray(pages)) return [];
    return pages.flatMap((p) =>
      (p.jobs ?? []).map((j) => ({
        name: String(j.name ?? "").slice(0, 180),
        conclusion: String(j.conclusion || j.status || "unknown").slice(0, 32),
      })),
    );
  } catch {
    return [];
  }
}

export function generateAllReports(
  data: ConsolidatedReportData,
  outDir: string,
  charts?: GeneratedCharts,
  jobs: JobEntry[] = [],
): { summaryHtmlPath: string; summaryJsonPath: string; generatedFiles: string[] } {
  fs.mkdirSync(outDir, { recursive: true });
  const generatedFiles: string[] = [];

  const summaryJsonPath = path.join(outDir, "summary.json");
  // Also preserve snake_case summary keys expected by any legacy tooling
  const compatSummary = {
    ...data,
    decision: data.qualityGate.decision,
    executed: data.totals.executed,
    pass_percent: data.totals.passRatePct,
    flaky_percent: data.totals.flakyRatePct,
    execution_percent: data.totals.completionRatePct,
    run_id: data.githubRunId,
    run_attempt: data.runAttempt,
    sha: data.commitSha,
    deployment_id: data.deploymentId,
    deployment_status: data.deploymentStatus,
    pages_url: data.pagesUrl,
    findings: data.qualityGate.reasons,
    counts: {
      passed: data.totals.passed,
      failed: data.totals.failed,
      skipped: data.totals.skipped,
      blocked: data.totals.blocked,
      flaky: data.totals.flaky,
    },
    grouped: {
      module: data.byModule,
      tags: data.bySuite,
      priority: data.byPriority,
      browser: data.byBrowser,
    },
  };
  fs.writeFileSync(summaryJsonPath, `${JSON.stringify(compatSummary, null, 2)}\n`, "utf8");
  generatedFiles.push(summaryJsonPath);

  if (jobs.length > 0) {
    const jobCsvPath = path.join(outDir, "Workflow_Job_Results.csv");
    const lines = ["GitHub job,Outcome", ...jobs.map((j) => `${safeCsvCell(j.name)},${safeCsvCell(j.conclusion)}`)];
    fs.writeFileSync(jobCsvPath, `${lines.join("\n")}\n`, "utf8");
    generatedFiles.push(jobCsvPath);
  }

  // Test_Execution_Summary.html
  const summaryHtmlPath = path.join(outDir, "Test_Execution_Summary.html");
  const kpiRows = Object.entries(compatSummary.counts)
    .map(([k, v]) => `<tr><th scope="row">${escapeHtml(k)}</th><td>${v}</td></tr>`)
    .join("");
  const srcList = Object.entries(data.sources)
    .map(([name, st]) => `<li>${escapeHtml(name)} &middot; ${escapeHtml(st.state)}</li>`)
    .join("");

  fs.writeFileSync(
    summaryHtmlPath,
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Delta Research QA &middot; ${escapeHtml(data.qualityGate.decision)}</title>` +
      `<style>body{font:14px system-ui;margin:2rem;color:#0f172a}table{border-collapse:collapse}th,td{padding:8px 14px;border:1px solid #cbd5e1}</style>` +
      `<h1>Delta Research QA &middot; ${escapeHtml(data.qualityGate.decision)}</h1>` +
      `<p>Pass rate: ${data.totals.passRatePct ?? "Unavailable"}% | Execution completion: ${data.totals.completionRatePct ?? "Unavailable"}%</p>` +
      `<table>${kpiRows}</table><h2>Sources</h2><ul>${srcList}</ul>` +
      `<p>Findings: ${escapeHtml(data.qualityGate.reasons.join("; ") || "None (all gates passed)")}</p></html>\n`,
    "utf8",
  );
  generatedFiles.push(summaryHtmlPath);

  // Detailed_QA_Report.html
  const detailedHtmlPath = path.join(outDir, "Detailed_QA_Report.html");
  const caseRows = data.cases
    .map(
      (c) =>
        `<tr><td>${escapeHtml(c.tcId)}</td><td>${escapeHtml(c.module)}</td><td>${escapeHtml(c.priority)}</td>` +
        `<td>${escapeHtml(c.browser || "api")}</td><td>${escapeHtml(c.status)}</td><td>${escapeHtml(c.title)}</td></tr>`,
    )
    .join("");
  const jobRows = jobs
    .map((j) => `<tr><td>${escapeHtml(j.name)}</td><td>${escapeHtml(j.conclusion)}</td></tr>`)
    .join("");

  fs.writeFileSync(
    detailedHtmlPath,
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Detailed QA Report</title>` +
      `<style>body{font:14px system-ui;margin:2rem;color:#0f172a}table{border-collapse:collapse;width:100%;margin-bottom:2rem}th,td{padding:7px 10px;border:1px solid #cbd5e1;text-align:left}th{background:#14283c;color:#fff}</style>` +
      `<h1>Detailed QA Report &middot; Build #${escapeHtml(data.githubRunId)}</h1>` +
      (jobs.length ? `<h2>Workflow Jobs</h2><table><thead><tr><th>GitHub Job</th><th>Outcome</th></tr></thead><tbody>${jobRows}</tbody></table>` : "") +
      `<h2>Executed Cases (${data.cases.length})</h2><table><thead><tr><th>Case ID</th><th>Module</th><th>Priority</th><th>Browser</th><th>Status</th><th>Scenario</th></tr></thead><tbody>${caseRows}</tbody></table></html>\n`,
    "utf8",
  );
  generatedFiles.push(detailedHtmlPath);

  // Financial_Validation_Report.html
  const finCases = data.cases.filter((c) => c.tags.includes("financial") || c.module === "Financial");
  const finHtmlPath = path.join(outDir, "Financial_Validation_Report.html");
  const finRows = finCases
    .map((c) => `<tr><td>${escapeHtml(c.tcId)}</td><td>${escapeHtml(c.status)}</td><td>${escapeHtml(c.title)}</td></tr>`)
    .join("");
  fs.writeFileSync(
    finHtmlPath,
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>Financial Validation Report</title>` +
      `<style>body{font:14px system-ui;margin:2rem;color:#0f172a}table{border-collapse:collapse;width:100%}th,td{padding:8px;border:1px solid #cbd5e1}</style>` +
      `<h1>Financial Validation &amp; Oracle Parity</h1><p>${finCases.filter((c) => c.status === "passed").length}/${finCases.length} passed</p>` +
      `<table><thead><tr><th>Case</th><th>Status</th><th>Scenario</th></tr></thead><tbody>${finRows}</tbody></table></html>\n`,
    "utf8",
  );
  generatedFiles.push(finHtmlPath);

  if (charts) {
    for (const p of [charts.distributionPng, charts.modulesPng, charts.suitesPng]) {
      if (fs.existsSync(p)) {
        const dest = path.join(outDir, path.basename(p));
        if (path.resolve(p) !== path.resolve(dest)) fs.copyFileSync(p, dest);
        generatedFiles.push(dest);
      }
    }
  }

  for (const extra of ["Requirements_Traceability_Matrix.csv", "Master_Test_Case_Catalog.csv", "Test_Execution_Results.csv", "Performance_Report.html"]) {
    const p = path.join(outDir, extra);
    if (fs.existsSync(p)) generatedFiles.push(p);
  }

  return { summaryHtmlPath, summaryJsonPath, generatedFiles };
}
