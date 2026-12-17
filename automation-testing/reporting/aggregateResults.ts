import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { AUTOMATION_ROOT } from "../src/core/environmentGuard";
import { sanitizeText } from "./sanitizeArtifacts";

export type CaseStatus = "passed" | "failed" | "skipped" | "flaky" | "blocked";

export interface NormalizedCase {
  key: string;
  tcId: string;
  reqId: string;
  module: string;
  priority: string;
  browser: string;
  title: string;
  status: CaseStatus;
  durationMs: number;
  retried: boolean;
  tags: string[];
  errorMessage: string | null;
  measured: string[];
  sources: string[];
}

export interface GroupCounts {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  blocked: number;
}

export interface SourceState {
  state: "available" | "incomplete" | "missing";
  counts?: Partial<GroupCounts>;
  reason?: string;
}

export interface QualityGateResult {
  decision: "GO" | "NO-GO" | "INCOMPLETE";
  softwareGatesPassed: boolean;
  reasons: string[];
  failedP0Count: number;
  financialFailed: boolean;
  tradingSafetyFailed: boolean;
  securityFailed: boolean;
  passRatePct: number | null;
  flakyRatePct: number | null;
  completionRatePct: number | null;
}

export interface PerformanceMetrics {
  requests_per_second?: number;
  p50_ms?: number;
  p95_ms?: number;
  p99_ms?: number;
  errors?: number;
}

export interface ConsolidatedReportData {
  projectName: string;
  environment: string;
  buildVersion: string;
  commitSha: string;
  githubRunId: string;
  runAttempt: string;
  deploymentId: string;
  deploymentStatus: string;
  workflow: string;
  branch: string;
  executedAtIst: string;
  generatedAt: string;
  pagesUrl: string;
  totals: {
    discovered: number;
    executed: number;
    passed: number;
    failed: number;
    flaky: number;
    skipped: number;
    blocked: number;
    retried: number;
    passRatePct: number | null;
    flakyRatePct: number | null;
    completionRatePct: number | null;
  };
  byPriority: Record<string, GroupCounts>;
  byModule: Record<string, GroupCounts>;
  bySuite: Record<string, GroupCounts>;
  byBrowser: Record<string, GroupCounts>;
  sources: Record<string, SourceState>;
  cases: NormalizedCase[];
  qualityGate: QualityGateResult;
  performance: PerformanceMetrics | null;
  securitySummary: Record<string, unknown> | null;
}

interface QualityGatesYaml {
  project?: string;
  thresholds?: {
    smoke_pass_rate_min?: number;
    p0_pass_rate_min?: number;
    financial_pass_rate_min?: number;
    trading_safety_pass_rate_min?: number;
    overall_regression_pass_rate_min?: number;
    max_flaky_rate_pct?: number;
  };
  mandatory_suites?: string[];
}

function emptyGroup(): GroupCounts {
  return { total: 0, passed: 0, failed: 0, flaky: 0, skipped: 0, blocked: 0 };
}

function bumpGroup(map: Record<string, GroupCounts>, key: string, status: CaseStatus): void {
  if (!key) return;
  if (!map[key]) map[key] = emptyGroup();
  map[key].total += 1;
  map[key][status] += 1;
}

export function loadQualityGates(): QualityGatesYaml {
  const ymlPath = path.join(AUTOMATION_ROOT, "config", "quality-gates.yml");
  if (!fs.existsSync(ymlPath)) return {};
  return (yaml.load(fs.readFileSync(ymlPath, "utf8")) as QualityGatesYaml) ?? {};
}

interface PwSpec {
  title?: string;
  file?: string;
  tags?: string[];
  tests?: {
    projectName?: string;
    status?: string;
    annotations?: { type?: string; description?: string }[];
    results?: { status?: string; duration?: number; error?: { message?: string } }[];
  }[];
}

interface PwSuite {
  title?: string;
  specs?: PwSpec[];
  suites?: PwSuite[];
}

function walkPlaywrightSuites(suites: PwSuite[] | undefined): PwSpec[] {
  if (!suites) return [];
  const out: PwSpec[] = [];
  for (const s of suites) {
    if (s.specs) out.push(...s.specs);
    if (s.suites) out.push(...walkPlaywrightSuites(s.suites));
  }
  return out;
}

export function parsePlaywrightJson(jsonPath: string, sourceName: string): NormalizedCase[] {
  const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as { errors?: unknown[]; suites?: PwSuite[] };
  if (raw.errors && raw.errors.length > 0) {
    throw new Error(`Playwright runner errors recorded in ${jsonPath}`);
  }
  const cases: NormalizedCase[] = [];
  for (const spec of walkPlaywrightSuites(raw.suites)) {
    const title = String(spec.title ?? "Unnamed Spec");
    const file = String(spec.file ?? "unknown");
    const rawTags = (spec.tags ?? []).map((t) => t.replace(/^@/, ""));
    const moduleFromPath = file.split("/")[0] || "ui";

    for (const t of spec.tests ?? []) {
      const results = t.results ?? [];
      const anns = new Map((t.annotations ?? []).map((a) => [a.type ?? "", a.description ?? ""]));
      const tcId = anns.get("tc_id") || (title.startsWith("TC-") ? title.split(" | ")[0] : `TC-${file}`);
      const reqId = anns.get("requirement") || "FR-GEN";
      const mod = anns.get("module") || moduleFromPath;
      const prio =
        anns.get("priority") ||
        rawTags.find((tag) => ["P0", "P1", "P2", "P3"].includes(tag)) ||
        "P1";
      const suitesList = (anns.get("suites") ? anns.get("suites")!.split(",") : rawTags).filter(Boolean);

      let status: CaseStatus = "passed";
      if (results.length === 0) {
        status = "skipped";
      } else if (t.status === "flaky") {
        status = "flaky";
      } else if (t.status === "unexpected") {
        status = results.some((r) => r.status === "interrupted" || r.status === "timedOut") ? "blocked" : "failed";
      } else if (t.status === "skipped") {
        status = "skipped";
      }

      const durationMs = results.reduce((sum, r) => sum + Number(r.duration ?? 0), 0);
      const errMsg = results.find((r) => r.error?.message)?.error?.message ?? null;
      const measured = (t.annotations ?? [])
        .filter((a) => a.type === "measured_outcome" && a.description)
        .map((a) => sanitizeText(a.description!));

      const browser = String(t.projectName || "chromium");
      cases.push({
        key: `${browser}::${file}::${title}`,
        tcId,
        reqId,
        module: mod,
        priority: prio,
        browser,
        title: sanitizeText(title),
        status,
        durationMs: Math.round(durationMs),
        retried: results.length > 1,
        tags: Array.from(new Set([...suitesList, ...rawTags])),
        errorMessage: errMsg ? sanitizeText(errMsg).slice(0, 500) : null,
        measured,
        sources: [sourceName],
      });
    }
  }
  return cases;
}

export function parseJunitXml(xmlPath: string, sourceName: string): NormalizedCase[] {
  const content = fs.readFileSync(xmlPath, "utf8");
  const cases: NormalizedCase[] = [];
  // Lightweight deterministic XML testcase parser supporting <testcase ...> with <failure>/<error>/<skipped>
  const caseRegex = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
  let match: RegExpExecArray | null;
  while ((match = caseRegex.exec(content)) !== null) {
    const attrs = match[1];
    const inner = match[2] ?? "";
    const attr = (name: string): string => {
      const m = new RegExp(`${name}="([^"]*)"`).exec(attrs);
      return m ? m[1] : "";
    };
    const classname = attr("classname") || sourceName;
    const name = attr("name") || "unnamed";
    const timeSec = Number(attr("time") || "0");
    let status: CaseStatus = "passed";
    let errMsg: string | null = null;
    if (/<(?:failure|error)\b[^>]*>/i.test(inner)) {
      status = "failed";
      const msgMatch = /message="([^"]*)"/i.exec(inner);
      errMsg = msgMatch ? sanitizeText(msgMatch[1]) : "Test failed";
    } else if (/<skipped\b/i.test(inner)) {
      status = "skipped";
    } else if (/<(?:flakyFailure|flakyError)\b/i.test(inner)) {
      status = "flaky";
    }

    const mod = classname.split(".").pop() || sourceName;
    const tcMatch = /(TC-[A-Z0-9-]+)/.exec(name);
    cases.push({
      key: `${sourceName}::${classname}::${name}`,
      tcId: tcMatch ? tcMatch[1] : name.slice(0, 48),
      reqId: "UNIT",
      module: mod,
      priority: sourceName.includes("safety") || sourceName.includes("financial") ? "P0" : "P1",
      browser: "",
      title: sanitizeText(name),
      status,
      durationMs: Math.round(timeSec * 1000),
      retried: status === "flaky",
      tags: [sourceName],
      errorMessage: errMsg,
      measured: [],
      sources: [sourceName],
    });
  }
  return cases;
}

export function aggregateTestResults(opts: {
  playwrightFiles?: { name: string; path: string }[];
  junitFiles?: { name: string; path: string }[];
  perfJsonPath?: string;
  securityJsonPath?: string;
  environment?: string;
  buildVersion?: string;
  workflow?: string;
  deploymentStatus?: string;
} = {}): ConsolidatedReportData {
  const gatesCfg = loadQualityGates();
  const caseMap = new Map<string, NormalizedCase>();
  const sources: Record<string, SourceState> = {};

  for (const src of opts.playwrightFiles ?? []) {
    if (!fs.existsSync(src.path)) {
      sources[src.name] = { state: "missing", reason: "File not found" };
      continue;
    }
    try {
      const parsed = parsePlaywrightJson(src.path, src.name);
      const srcCounts = emptyGroup();
      for (const c of parsed) {
        srcCounts.total += 1;
        srcCounts[c.status] += 1;
        const existing = caseMap.get(c.key);
        if (existing) {
          if (c.status === "failed") existing.status = "failed";
          existing.tags = Array.from(new Set([...existing.tags, ...c.tags]));
          existing.sources.push(src.name);
        } else {
          caseMap.set(c.key, c);
        }
      }
      sources[src.name] = { state: "available", counts: srcCounts };
    } catch (err) {
      sources[src.name] = { state: "incomplete", reason: (err as Error).message };
    }
  }

  for (const src of opts.junitFiles ?? []) {
    if (!fs.existsSync(src.path)) {
      sources[src.name] = { state: "missing", reason: "File not found" };
      continue;
    }
    try {
      const parsed = parseJunitXml(src.path, src.name);
      const srcCounts = emptyGroup();
      for (const c of parsed) {
        srcCounts.total += 1;
        srcCounts[c.status] += 1;
        if (!caseMap.has(c.key)) caseMap.set(c.key, c);
      }
      sources[src.name] = { state: "available", counts: srcCounts };
    } catch (err) {
      sources[src.name] = { state: "incomplete", reason: (err as Error).message };
    }
  }

  const cases = Array.from(caseMap.values());
  const counts = emptyGroup();
  const byPriority: Record<string, GroupCounts> = {};
  const byModule: Record<string, GroupCounts> = {};
  const bySuite: Record<string, GroupCounts> = {};
  const byBrowser: Record<string, GroupCounts> = {};

  for (const c of cases) {
    counts.total += 1;
    counts[c.status] += 1;
    bumpGroup(byPriority, c.priority, c.status);
    bumpGroup(byModule, c.module, c.status);
    if (c.browser) bumpGroup(byBrowser, c.browser, c.status);
    for (const tag of c.tags) {
      bumpGroup(bySuite, tag, c.status);
    }
  }

  const executed = counts.passed + counts.failed + counts.flaky;
  const passRatePct = executed > 0 ? Math.round((counts.passed / executed) * 10_000) / 100 : null;
  const flakyRatePct = executed > 0 ? Math.round((counts.flaky / executed) * 10_000) / 100 : null;
  const completionRatePct = cases.length > 0 ? Math.round((executed / cases.length) * 10_000) / 100 : null;

  const failedP0Count = byPriority.P0?.failed ?? 0;
  const financialFailed = (bySuite.financial?.failed ?? 0) > 0;
  const tradingSafetyFailed = (bySuite.trading_safety?.failed ?? 0) > 0 || (bySuite["trading-safety"]?.failed ?? 0) > 0;
  const securityFailed = (bySuite.security?.failed ?? 0) > 0;

  const reasons: string[] = [];
  if (failedP0Count > 0) reasons.push(`${failedP0Count} P0 test case(s) failed`);
  if (financialFailed) reasons.push("Financial oracle/fee accuracy test failure");
  if (tradingSafetyFailed) reasons.push("Trading safety / permission gate failure");
  if (securityFailed) reasons.push("Security / secret hygiene test failure");
  if (counts.failed > 0 && reasons.length === 0) reasons.push(`${counts.failed} test case(s) failed`);

  const minPass = gatesCfg.thresholds?.overall_regression_pass_rate_min ?? 98;
  const maxFlaky = gatesCfg.thresholds?.max_flaky_rate_pct ?? 2;
  if (passRatePct !== null && passRatePct < minPass) {
    reasons.push(`Pass rate ${passRatePct}% below ${minPass}% threshold`);
  }
  if (flakyRatePct !== null && flakyRatePct >= maxFlaky) {
    reasons.push(`Flaky rate ${flakyRatePct}% at or above ${maxFlaky}% threshold`);
  }

  const incomplete =
    executed === 0 ||
    counts.blocked > 0 ||
    Object.values(sources).some((s) => s.state === "incomplete");

  const decision: QualityGateResult["decision"] =
    reasons.length > 0 ? "NO-GO" : incomplete ? "INCOMPLETE" : "GO";

  let performance: PerformanceMetrics | null = null;
  if (opts.perfJsonPath && fs.existsSync(opts.perfJsonPath)) {
    try {
      const perfData = JSON.parse(fs.readFileSync(opts.perfJsonPath, "utf8")) as {
        results?: { latencyP50Ms?: number; latencyP95Ms?: number; latencyP99Ms?: number; requestsPerSecMean?: number; errors?: number }[];
      };
      if (perfData.results && perfData.results.length > 0) {
        performance = {
          p50_ms: Math.max(...perfData.results.map((r) => r.latencyP50Ms ?? 0)),
          p95_ms: Math.max(...perfData.results.map((r) => r.latencyP95Ms ?? 0)),
          p99_ms: Math.max(...perfData.results.map((r) => r.latencyP99Ms ?? 0)),
          requests_per_second: Math.round(
            (perfData.results.reduce((s, r) => s + (r.requestsPerSecMean ?? 0), 0) / perfData.results.length) * 100,
          ) / 100,
          errors: perfData.results.reduce((s, r) => s + (r.errors ?? 0), 0),
        };
      }
    } catch {
      performance = null;
    }
  }

  let securitySummary: Record<string, unknown> | null = null;
  if (opts.securityJsonPath && fs.existsSync(opts.securityJsonPath)) {
    try {
      securitySummary = JSON.parse(fs.readFileSync(opts.securityJsonPath, "utf8")) as Record<string, unknown>;
    } catch {
      securitySummary = null;
    }
  }

  const now = new Date();
  const executedAtIst = now.toLocaleString("en-IN", {
    timeZone: process.env.QA_REPORT_TIMEZONE || "Asia/Kolkata",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
    timeZoneName: "short",
  });

  return {
    projectName: gatesCfg.project || "Delta Research — Options & Gold Trading Desk",
    environment: opts.environment || process.env.QA_ENV || process.env.TEST_ENV || "ci",
    buildVersion: opts.buildVersion || process.env.GITHUB_RUN_NUMBER || "local",
    commitSha: process.env.QA_COMMIT_SHA || process.env.GITHUB_SHA || "local",
    githubRunId: process.env.QA_RUN_ID || process.env.GITHUB_RUN_ID || "local",
    runAttempt: process.env.QA_RUN_ATTEMPT || process.env.GITHUB_RUN_ATTEMPT || "1",
    deploymentId: process.env.QA_DEPLOYMENT_ID || "—",
    deploymentStatus: process.env.QA_DEPLOYMENT_STATUS || "not attempted",
    workflow: opts.workflow || process.env.QA_PARENT_NAME || process.env.GITHUB_WORKFLOW || "Delta Research QA",
    branch: process.env.QA_BRANCH || process.env.GITHUB_REF_NAME || "main",
    executedAtIst,
    generatedAt: now.toISOString(),
    pagesUrl: process.env.QA_REPORT_PAGES_URL || "",
    totals: {
      discovered: cases.length,
      executed,
      passed: counts.passed,
      failed: counts.failed,
      flaky: counts.flaky,
      skipped: counts.skipped,
      blocked: counts.blocked,
      retried: cases.filter((c) => c.retried).length,
      passRatePct,
      flakyRatePct,
      completionRatePct,
    },
    byPriority,
    byModule,
    bySuite,
    byBrowser,
    sources,
    cases,
    qualityGate: {
      decision,
      softwareGatesPassed: reasons.length === 0,
      reasons,
      failedP0Count,
      financialFailed,
      tradingSafetyFailed,
      securityFailed,
      passRatePct,
      flakyRatePct,
      completionRatePct,
    },
    performance,
    securitySummary,
  };
}
