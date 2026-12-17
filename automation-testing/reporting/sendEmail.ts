import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import nodemailer from "nodemailer";
import { AUTOMATION_ROOT } from "../src/core/environmentGuard";
import type { ConsolidatedReportData } from "./aggregateResults";
import type { GeneratedCharts } from "./generateCharts";
import type { JobEntry } from "./generateSummary";
import { assertAttachmentsSafe, escapeHtml, sanitizeText, trustedHttpsUrl } from "./sanitizeArtifacts";

const ALLOWED_SMTP_HOSTS = new Set(["smtp.gmail.com", "smtp-relay.brevo.com", "smtp-relay.sendinblue.com"]);
const EMAIL_REGEX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

const STATUS_STYLE: Record<string, [string, string]> = {
  GO: ["PASS", "#117456"],
  "NO-GO": ["FAIL", "#a52a3b"],
  INCOMPLETE: ["PARTIAL", "#965809"],
};

export function validateEmailList(raw: string): string[] {
  const items = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const item of items) {
    if (!EMAIL_REGEX.test(item)) {
      throw new Error(`Invalid QA reporting mailbox: ${item}`);
    }
  }
  return Array.from(new Set(items));
}

export function buildEmailSubject(data: ConsolidatedReportData): string {
  const icon =
    data.deploymentStatus === "failure" || data.deploymentStatus === "cancelled" || data.deploymentStatus === "timed_out"
      ? "FAIL"
      : STATUS_STYLE[data.qualityGate.decision]?.[0] ?? "PARTIAL";
  const envTitle = (data.environment || "QA").replace(/^./, (c) => c.toUpperCase());
  return `[${icon}] Delta Research | ${envTitle} QA Report | Build #${data.githubRunId || "local"}`;
}

function badgePill(state: string): string {
  const low = state.toLowerCase();
  const cls = ["available", "passed", "success", "go", "pass"].includes(low)
    ? "ok"
    : ["failed", "failure", "no-go", "timed_out", "fail"].includes(low)
      ? "bad"
      : "warn";
  return `<span class="badge ${cls}">${escapeHtml(state)}</span>`;
}

function buildKpiInfographicsHtml(data: ConsolidatedReportData, passRate: string, completion: string): string {
  const t = data.totals;
  const total = Math.max(t.executed + t.skipped + t.blocked, 1);
  const cards: [string, string, string, string][] = [
    ["Executed", String(t.executed), `${t.discovered} discovered`, "#0f172a"],
    ["Passed", String(t.passed), `${passRate} pass rate`, "#065f46"],
    ["Failed", String(t.failed), t.failed === 0 ? "0 failures" : "Action required", t.failed === 0 ? "#065f46" : "#991b1b"],
    ["Flaky", String(t.flaky), `${t.retried} retried`, t.flaky === 0 ? "#52677a" : "#92400e"],
    ["Skipped / Blocked", `${t.skipped} / ${t.blocked}`, t.executed === 0 ? "Not executed" : `${completion} ran`, "#52677a"],
  ];
  const tds = cards
    .map(
      ([lbl, val, sub, col]) =>
        `<td class="kpi" width="20%"><small>${escapeHtml(lbl)}</small><strong style="color:${col}">${escapeHtml(val)}</strong><span>${escapeHtml(sub)}</span></td>`,
    )
    .join("");

  const segs: [keyof typeof t, string][] = [
    ["passed", "#10b981"],
    ["flaky", "#f59e0b"],
    ["failed", "#ef4444"],
    ["skipped", "#64748b"],
    ["blocked", "#d97706"],
  ];
  const cells = segs
    .filter(([k]) => Number(t[k]) > 0)
    .map(([k, col]) => `<td width="${Math.max(1, Math.round((100 * Number(t[k])) / total))}%" style="height:10px;background:${col}"></td>`)
    .join("");
  const bar = cells ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="bar-wrap"><tr>${cells}</tr></table>` : "";

  return `<table role="presentation" width="100%" class="kpis"><tr>${tds}</tr></table>${bar}`;
}

function buildInsightCardsHtml(data: ConsolidatedReportData): string {
  const panels: string[] = [];
  const browsers = Object.entries(data.byBrowser);
  if (browsers.length > 0) {
    const rows = browsers
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, b]) => {
        const tot = Math.max(b.passed + b.failed + b.flaky, 1);
        const pct = Math.round((100 * b.passed) / tot);
        const col = b.failed === 0 ? "#10b981" : "#ef4444";
        return (
          `<tr><td><strong>${escapeHtml(name)}</strong></td>` +
          `<td width="38%"><table width="100%" cellpadding="0" cellspacing="0" style="background:#e2e8f0;border-radius:999px;overflow:hidden"><tr><td width="${pct}%" style="height:7px;background:${col}"></td><td></td></tr></table></td>` +
          `<td class="num">${b.passed} pass &middot; ${b.failed} fail</td></tr>`
        );
      })
      .join("");
    panels.push(`<div class="card"><h2>Cross-Browser Matrix (${browsers.length} Projects)</h2><table class="tbl">${rows}</table></div>`);
  }

  const sec = data.securitySummary as Record<string, unknown> | null;
  if (sec) {
    const npm = (sec.npm_vulnerabilities ?? {}) as Record<string, unknown>;
    const secRows: [string, string][] = [
      ["Trivy Secrets", String(sec.trivy_secrets ?? 0)],
      ["Container Misconfigs", String(sec.trivy_misconfigurations ?? 0)],
      ["NPM Critical CVEs", String(npm.critical ?? 0)],
      ["Package Advisories", String(sec.advisory_count ?? 0)],
    ];
    const secHtml = secRows.map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td class="num"><strong>${escapeHtml(v)}</strong></td></tr>`).join("");
    panels.push(`<div class="card"><h2>Security &amp; Packaging Posture ${badgePill(String(sec.status ?? "passed"))}</h2><table class="tbl">${secHtml}</table></div>`);
  }

  if (panels.length === 2) {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:4px"><tr><td width="50%" valign="top" style="padding-right:7px">${panels[0]}</td><td width="50%" valign="top" style="padding-left:7px">${panels[1]}</td></tr></table>`;
  }
  return panels.join("");
}

export function renderGlassEmailHtml(opts: {
  data: ConsolidatedReportData;
  attachmentsSummary: string;
  chartNames: { cidKey: string; label: string }[];
  jobs?: JobEntry[];
  artifactUrl?: string;
  pagesUrl?: string;
}): { subject: string; plain: string; html: string } {
  const { data } = opts;
  const [decisionBadge, accent] = STATUS_STYLE[data.qualityGate.decision] ?? ["PARTIAL", "#965809"];
  const passRate = data.totals.passRatePct !== null ? `${data.totals.passRatePct}%` : "Unavailable";
  const completion = data.totals.completionRatePct !== null ? `${data.totals.completionRatePct}%` : "Unavailable";
  const link = trustedHttpsUrl(opts.artifactUrl ?? process.env.QA_REPORT_ARTIFACT_URL ?? "");
  const liveBase = trustedHttpsUrl(opts.pagesUrl ?? data.pagesUrl ?? process.env.QA_REPORT_PAGES_URL ?? "", true).replace(/\/$/, "");

  const suiteEntries = Object.entries(data.sources);
  const suitesTable = suiteEntries.length
    ? `<table class="tbl"><thead><tr><th>Suite</th><th>State</th><th class="num">Passed</th><th class="num">Failed</th><th class="num">Flaky</th><th class="num">Skipped</th></tr></thead><tbody>${suiteEntries
        .map(([name, st]) => {
          const c = st.counts ?? {};
          return `<tr><td><strong>${escapeHtml(name)}</strong></td><td>${badgePill(st.state)}</td><td class="num">${c.passed ?? "—"}</td><td class="num">${c.failed ?? "—"}</td><td class="num">${c.flaky ?? "—"}</td><td class="num">${c.skipped ?? "—"}</td></tr>`;
        })
        .join("")}</tbody></table>`
    : "<p style='margin:0;color:#52677a'>No suite evidence records attached.</p>";

  const jobsSection =
    opts.jobs && opts.jobs.length > 0
      ? `<div class="card"><h2>GitHub Actions Jobs (${opts.jobs.length})</h2><table class="tbl">${opts.jobs
          .map((j) => `<tr><td>${escapeHtml(j.name)}</td><td class="num">${badgePill(j.conclusion)}</td></tr>`)
          .join("")}</table></div>`
      : "";

  let liveReportsHtml = "";
  if (liveBase) {
    const btns: [string, string, string][] = [
      ["Custom QA Report", `${liveBase}/custom/`, "btn"],
      ["Allure Report", `${liveBase}/allure/`, "btn btn-t"],
      ["Playwright Cross-Browser", `${liveBase}/playwright/`, "btn btn-b"],
      ["QA Portal Home", `${liveBase}/`, "btn btn-s"],
      ["Financial Report", `${liveBase}/custom/Financial_Validation_Report.html`, "btn btn-s"],
      ["Security Audit", `${liveBase}/custom/Security_Audit_Summary.html`, "btn btn-s"],
      ["Traceability Matrix", `${liveBase}/custom/REQUIREMENTS_TRACEABILITY_MATRIX.html`, "btn btn-s"],
    ];
    if (link) btns.push(["Workflow Run", link, "btn btn-s"]);
    liveReportsHtml = `<div class="card"><h2>Live Interactive Reports (GitHub Pages)</h2><div>${btns
      .map(([lbl, href, cls]) => `<a href="${escapeHtml(href)}" class="${cls}">${escapeHtml(lbl)}</a>`)
      .join("")}</div></div>`;
  }

  const chartsHtml = opts.chartNames
    .map(
      (c) =>
        `<div class="card"><h2>${escapeHtml(c.label)}</h2>` +
        `<img src="cid:${escapeHtml(c.cidKey)}@qa.delta.invalid" alt="${escapeHtml(c.label)}" width="100%" style="display:block;width:100%;max-width:100%;height:auto;border-radius:8px"></div>`,
    )
    .join("");

  const attPills = opts.attachmentsSummary
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<span class="att">${escapeHtml(p)}</span>`)
    .join("");

  const tpl = fs.readFileSync(path.join(AUTOMATION_ROOT, "reporting", "templates", "deployment_report.html"), "utf8");
  const values: Record<string, string> = {
    workflow: escapeHtml(data.workflow),
    branch: escapeHtml(data.branch),
    environment: escapeHtml(data.environment),
    run: escapeHtml(data.githubRunId),
    attempt: escapeHtml(data.runAttempt),
    commit_html: escapeHtml(data.commitSha.slice(0, 7) || "local"),
    deployment: escapeHtml(data.deploymentStatus),
    deployment_id: escapeHtml(data.deploymentId),
    timestamp: escapeHtml(data.executedAtIst),
    accent,
    decision_badge: escapeHtml(`${data.qualityGate.decision} · ${decisionBadge}`),
    pass_rate: escapeHtml(passRate),
    completion: escapeHtml(completion),
    kpi_infographics: buildKpiInfographicsHtml(data, passRate, completion),
    live_reports: liveReportsHtml,
    insight_cards: buildInsightCardsHtml(data),
    charts: chartsHtml,
    suites_table: suitesTable,
    jobs_section: jobsSection,
    findings: escapeHtml(data.qualityGate.reasons.join(" · ") || "All quality gates and mandatory suites passed cleanly."),
    attachments: attPills,
    link: link ? `<a href="${escapeHtml(link)}">Open authorized workflow artifacts</a>` : "Workflow artifact link unavailable.",
  };

  const html = tpl.replace(/\$([a-z_][a-z0-9_]*)/g, (m, key) => (key in values ? values[key] : m));
  const plain = sanitizeText(
    `Delta Research QA · ${data.qualityGate.decision}\n` +
      `Workflow: ${data.workflow}\n` +
      `Build: ${data.githubRunId} · Commit: ${data.commitSha}\n` +
      `Executed: ${data.totals.executed} · Pass rate: ${passRate}\n` +
      (liveBase
        ? `Custom QA Report (GitHub Pages): ${liveBase}/custom/\n` +
          `Allure Report (GitHub Pages): ${liveBase}/allure/\n` +
          `Playwright Report (GitHub Pages): ${liveBase}/playwright/\n` +
          `QA Portal Home: ${liveBase}/\n`
        : "") +
      `Findings: ${data.qualityGate.reasons.join(" · ") || "All passed"}\n`,
  );

  return { subject: buildEmailSubject(data), plain, html };
}

export async function dispatchQaReportEmail(opts: {
  data: ConsolidatedReportData;
  candidateAttachments: string[];
  charts?: GeneratedCharts;
  jobs?: JobEntry[];
  dryRun?: boolean;
  reportsDir: string;
}): Promise<{ status: "dry-run" | "accepted" | "duplicate-suppressed"; emlPath: string; htmlPath: string }> {
  const maxMb = Number(process.env.QA_REPORT_MAX_ATTACHMENT_MB || "15");
  const maxBytes = maxMb * 1024 * 1024;
  const sender =
    process.env.QA_SMTP_FROM || process.env.QA_GMAIL_ADDRESS || (opts.dryRun ? "qa@example.invalid" : "");
  const to = validateEmailList(
    process.env.QA_REPORT_RECIPIENTS || (opts.dryRun ? "reviewer@example.invalid" : ""),
  );
  const cc = validateEmailList(process.env.QA_REPORT_CC || "");
  const bcc = validateEmailList(process.env.QA_REPORT_BCC || "");

  if (!EMAIL_REGEX.test(sender) || to.length === 0) {
    throw new Error("Valid QA sender and recipient addresses are required");
  }

  assertAttachmentsSafe(opts.candidateAttachments, maxBytes);
  const keptAttachments: { filename: string; path: string }[] = [];
  let runningBytes = 0;
  for (const fp of opts.candidateAttachments) {
    if (!fs.existsSync(fp)) continue;
    const sz = fs.statSync(fp).size;
    if (runningBytes + sz <= maxBytes) {
      runningBytes += sz;
      keptAttachments.push({ filename: path.basename(fp), path: fp });
    }
  }

  const inlineCharts: { cidKey: string; label: string; path: string }[] = [];
  if (opts.charts) {
    const entries: [string, string, string][] = [
      ["distribution", "Test result distribution", opts.charts.distributionPng],
      ["modules", "Module test results", opts.charts.modulesPng],
      ["suites", "Test suite results", opts.charts.suitesPng],
    ];
    for (const [cidKey, label, fp] of entries) {
      if (fs.existsSync(fp)) inlineCharts.push({ cidKey, label, path: fp });
    }
  }

  const attSummary = keptAttachments.map((a) => a.filename).join(", ") || "None";
  const rendered = renderGlassEmailHtml({
    data: opts.data,
    attachmentsSummary: attSummary,
    chartNames: inlineCharts,
    jobs: opts.jobs,
  });

  const identityHash = crypto
    .createHash("sha256")
    .update(JSON.stringify([opts.data.deploymentId, opts.data.commitSha, opts.data.githubRunId, opts.data.runAttempt]))
    .digest("hex");
  const senderDomain = sender.split("@")[1] || "qa.delta.invalid";
  const messageId = `<qa-${identityHash}@${senderDomain}>`;

  const attachments = [
    ...inlineCharts.map((c) => ({ filename: `${c.cidKey}.png`, path: c.path, cid: `${c.cidKey}@qa.delta.invalid` })),
    ...keptAttachments,
  ];

  const outDir = opts.reportsDir;
  fs.mkdirSync(outDir, { recursive: true });
  const htmlPath = path.join(outDir, "qa-report.html");
  const emlPath = path.join(outDir, "qa-report.eml");
  fs.writeFileSync(htmlPath, rendered.html, "utf8");

  const senderName = process.env.QA_REPORT_SENDER_NAME || "Delta Research | Quality Engineering";
  const mailOptions = {
    from: `"${senderName}" <${sender}>`,
    to: to.join(", "),
    ...(cc.length > 0 ? { cc: cc.join(", ") } : {}),
    ...(bcc.length > 0 ? { bcc: bcc.join(", ") } : {}),
    subject: rendered.subject,
    text: rendered.plain,
    html: rendered.html,
    messageId,
    attachments,
  };

  if (opts.dryRun) {
    const streamTransport = nodemailer.createTransport({ streamTransport: true, newline: "unix", buffer: true });
    const info = await streamTransport.sendMail(mailOptions);
    fs.writeFileSync(emlPath, info.message as Buffer);
    fs.writeFileSync(path.join(outDir, "delivery.json"), JSON.stringify({ qa_delivery: "dry-run" }));
    return { status: "dry-run", emlPath, htmlPath };
  }

  const host = (process.env.QA_SMTP_HOST || "smtp-relay.brevo.com").trim();
  const port = Number((process.env.QA_SMTP_PORT || "587").trim());
  if (!ALLOWED_SMTP_HOSTS.has(host) || port !== 587) {
    throw new Error(`Unsupported SMTP relay (${host}:${port}); STARTTLS on approved relay port 587 is required`);
  }
  const pass = (process.env.QA_SMTP_PASSWORD || process.env.QA_GMAIL_APP_PASSWORD || "").trim();
  const user = (process.env.QA_SMTP_USER || process.env.QA_GMAIL_ADDRESS || sender).trim();
  if (process.env.QA_REPORT_ENABLED?.toLowerCase() !== "true" || !pass) {
    throw new Error("QA mail delivery disabled or SMTP credentials missing");
  }

  const ledgerPath = path.join(outDir, "delivery.sqlite");
  const ledger = new DatabaseSync(ledgerPath);
  ledger.exec("CREATE TABLE IF NOT EXISTS mail (identity TEXT PRIMARY KEY, status TEXT NOT NULL)");
  const dup = ledger.prepare("SELECT 1 FROM mail WHERE identity = ?").get(messageId);
  if (dup) {
    ledger.close();
    return { status: "duplicate-suppressed", emlPath, htmlPath };
  }
  ledger.prepare("INSERT OR IGNORE INTO mail VALUES (?, 'submission-pending')").run(messageId);

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: false,
    requireTLS: true,
    auth: { user, pass },
  });
  const info = await transporter.sendMail(mailOptions);
  const rejected = Array.isArray(info.rejected) ? info.rejected : [];
  const accepted = Array.isArray(info.accepted) ? info.accepted : [];
  if (rejected.length > 0 || accepted.length === 0) {
    ledger.prepare("UPDATE mail SET status = 'rejected' WHERE identity = ?").run(messageId);
    ledger.close();
    throw new Error(`SMTP relay did not accept recipients (accepted=${accepted.length}, rejected=${rejected.join(",")}, response=${info.response})`);
  }
  ledger.prepare("UPDATE mail SET status = 'accepted' WHERE identity = ?").run(messageId);
  ledger.close();
  fs.writeFileSync(
    path.join(outDir, "delivery.json"),
    JSON.stringify({
      qa_delivery: "accepted",
      messageId: info.messageId,
      response: info.response,
      accepted,
    }),
  );
  return { status: "accepted", emlPath, htmlPath };
}

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const flagVal = (flag: string): string | undefined => {
      const idx = args.indexOf(flag);
      return idx >= 0 ? args[idx + 1] : undefined;
    };
    const summaryPath = path.resolve(flagVal("--summary") ?? path.join(AUTOMATION_ROOT, "reports", "summary.json"));
    const outDir = path.resolve(flagVal("--output") ?? path.join(AUTOMATION_ROOT, "reports", "email"));
    const jobsJsonPath = flagVal("--jobs-json");
    const dryRun = args.includes("--dry-run") || !args.includes("--send");

    if (!fs.existsSync(summaryPath)) {
      throw new Error(`Summary JSON not found at ${summaryPath}`);
    }
    const raw = JSON.parse(fs.readFileSync(summaryPath, "utf8")) as ConsolidatedReportData & {
      decision?: "GO" | "NO-GO" | "INCOMPLETE";
      run_id?: string;
      run_attempt?: string;
      sha?: string;
      deployment_id?: string;
      deployment_status?: string;
      pages_url?: string;
      findings?: string[];
    };
    const parentConclusion = process.env.QA_PARENT_CONCLUSION;
    const effectiveDecision: "GO" | "NO-GO" | "INCOMPLETE" =
      parentConclusion === "failure" || parentConclusion === "timed_out"
        ? "NO-GO"
        : parentConclusion && parentConclusion !== "success"
          ? "INCOMPLETE"
          : raw.qualityGate?.decision ?? raw.decision ?? "INCOMPLETE";

    const data: ConsolidatedReportData = {
      ...raw,
      workflow: process.env.QA_PARENT_NAME || raw.workflow || "Delta Research QA",
      githubRunId: process.env.QA_RUN_ID || raw.githubRunId || raw.run_id || "local",
      runAttempt: process.env.QA_RUN_ATTEMPT || raw.runAttempt || raw.run_attempt || "1",
      commitSha: process.env.QA_COMMIT_SHA || raw.commitSha || raw.sha || "local",
      branch: process.env.QA_BRANCH || raw.branch || "main",
      deploymentId: process.env.QA_DEPLOYMENT_ID || raw.deploymentId || raw.deployment_id || "—",
      deploymentStatus: process.env.QA_DEPLOYMENT_STATUS || raw.deploymentStatus || raw.deployment_status || "not attempted",
      pagesUrl: process.env.QA_REPORT_PAGES_URL || raw.pagesUrl || raw.pages_url || "",
      qualityGate: {
        ...(raw.qualityGate ?? {
          softwareGatesPassed: effectiveDecision === "GO",
          reasons: raw.findings ?? [],
          failedP0Count: 0,
          financialFailed: false,
          tradingSafetyFailed: false,
          securityFailed: false,
          passRatePct: raw.totals?.passRatePct ?? null,
          flakyRatePct: raw.totals?.flakyRatePct ?? null,
          completionRatePct: raw.totals?.completionRatePct ?? null,
        }),
        decision: effectiveDecision,
      },
    };

    const summaryDir = path.dirname(summaryPath);
    const candidateFiles = [
      "Detailed_QA_Report.html",
      "Workflow_Job_Results.csv",
      "Test_Execution_Summary.html",
      "Test_Execution_Results.csv",
      "Financial_Validation_Report.html",
      "Security_Audit_Summary.html",
      "Backtest_Matrix_Summary.html",
      "Performance_Report.html",
      "Requirements_Traceability_Matrix.csv",
      "JUnit_Results.zip",
    ]
      .map((f) => path.join(summaryDir, f))
      .filter((p) => fs.existsSync(p));

    const chartsDir = fs.existsSync(path.join(summaryDir, "charts", "distribution.png"))
      ? path.join(summaryDir, "charts")
      : summaryDir;
    const charts: GeneratedCharts | undefined = fs.existsSync(path.join(chartsDir, "distribution.png"))
      ? {
          distributionPng: path.join(chartsDir, "distribution.png"),
          modulesPng: path.join(chartsDir, "modules.png"),
          suitesPng: path.join(chartsDir, "suites.png"),
        }
      : undefined;

    let jobs: JobEntry[] = [];
    if (jobsJsonPath && fs.existsSync(jobsJsonPath)) {
      const pages = JSON.parse(fs.readFileSync(jobsJsonPath, "utf8")) as { jobs?: { name?: string; conclusion?: string; status?: string }[] }[];
      if (Array.isArray(pages)) {
        jobs = pages.flatMap((p) =>
          (p.jobs ?? []).map((j) => ({
            name: String(j.name ?? "").slice(0, 180),
            conclusion: String(j.conclusion || j.status || "unknown").slice(0, 32),
          })),
        );
      }
    }

    const res = await dispatchQaReportEmail({
      data,
      candidateAttachments: candidateFiles,
      charts,
      jobs,
      dryRun,
      reportsDir: outDir,
    });
    console.log(JSON.stringify({ qa_delivery: res.status }));
  })().catch((err) => {
    console.error(JSON.stringify({ qa_delivery: "failed_or_uncertain", error: (err as Error).message }));
    process.exit(1);
  });
}
