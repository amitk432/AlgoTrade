import fs from "node:fs";
import path from "node:path";
import type { ConsolidatedReportData } from "./aggregateResults";
import { escapeHtml, safeCsvCell } from "./sanitizeArtifacts";

function writeCsv(filePath: string, headers: string[], rows: unknown[][]): void {
  const lines = [
    headers.map(safeCsvCell).join(","),
    ...rows.map((r) => r.map(safeCsvCell).join(",")),
  ];
  fs.writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
}

function writeHtmlTable(filePath: string, title: string, headers: string[], rows: unknown[][]): void {
  const thead = headers.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join("");
  const tbody = rows
    .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(String(c ?? ""))}</td>`).join("")}</tr>`)
    .join("\n");
  fs.writeFileSync(
    filePath,
    `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
      `<style>body{font:14px system-ui;margin:2rem;color:#0f172a}table{border-collapse:collapse;width:100%}` +
      `th,td{padding:8px 10px;border:1px solid #cbd5e1;text-align:left}th{background:#14283c;color:#fff}</style>` +
      `<h1>${escapeHtml(title)}</h1><table><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table></html>\n`,
    "utf8",
  );
}

export function generateRtmAndMatrices(data: ConsolidatedReportData, outDir: string, docsOutDir?: string): void {
  fs.mkdirSync(outDir, { recursive: true });
  const rtmHeaders = [
    "Requirement",
    "Module",
    "Risk",
    "Case ID",
    "Scenario",
    "Browser/Source",
    "Status",
    "Measured Outcome",
  ];
  const rtmRows = data.cases.map((c) => [
    c.reqId,
    c.module,
    c.priority,
    c.tcId,
    c.title,
    c.browser || c.sources.join("+"),
    c.status.toUpperCase(),
    c.measured.join("; ") || "—",
  ]);

  const catalogHeaders = ["Case ID", "Module", "Priority", "Suites", "Scenario", "Source", "Status", "Duration ms"];
  const catalogRows = data.cases.map((c) => [
    c.tcId,
    c.module,
    c.priority,
    c.tags.join(", "),
    c.title,
    c.sources.join(", "),
    c.status,
    c.durationMs,
  ]);

  const execHeaders = ["Key", "Case ID", "Requirement", "Module", "Priority", "Browser", "Status", "Retried", "Seconds", "Diagnostic"];
  const execRows = data.cases.map((c) => [
    c.key,
    c.tcId,
    c.reqId,
    c.module,
    c.priority,
    c.browser,
    c.status,
    c.retried,
    (c.durationMs / 1000).toFixed(3),
    c.errorMessage || "",
  ]);

  for (const dir of docsOutDir ? [outDir, docsOutDir] : [outDir]) {
    fs.mkdirSync(dir, { recursive: true });
    writeCsv(path.join(dir, "Requirements_Traceability_Matrix.csv"), rtmHeaders, rtmRows);
    writeCsv(path.join(dir, "REQUIREMENTS_TRACEABILITY_MATRIX.csv"), rtmHeaders, rtmRows);
    writeHtmlTable(path.join(dir, "REQUIREMENTS_TRACEABILITY_MATRIX.html"), "Requirements Traceability Matrix", rtmHeaders, rtmRows);
    writeCsv(path.join(dir, "Master_Test_Case_Catalog.csv"), catalogHeaders, catalogRows);
    writeCsv(path.join(dir, "MASTER_TEST_CASE_CATALOG.csv"), catalogHeaders, catalogRows);
    writeHtmlTable(path.join(dir, "MASTER_TEST_CASE_CATALOG.html"), "Master Test Case Catalog", catalogHeaders, catalogRows);
  }

  writeCsv(path.join(outDir, "Test_Execution_Results.csv"), execHeaders, execRows);
}
