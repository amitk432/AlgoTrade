import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { AUTOMATION_ROOT, REPO_ROOT } from "../src/core/environmentGuard";
import { aggregateTestResults, type NormalizedCase } from "./aggregateResults";
import { generateStaticCharts } from "./generateCharts";
import { generateRtmAndMatrices } from "./generateRtm";
import { generateAllReports, parseJobsJson } from "./generateSummary";
import { preparePagesSite } from "./preparePagesSite";
import { dispatchQaReportEmail } from "./sendEmail";

function exportNonPlaywrightCasesToAllure(cases: NormalizedCase[], allureResultsDir: string): void {
  fs.mkdirSync(allureResultsDir, { recursive: true });
  for (const c of cases) {
    // Only synthesize Allure JSON for JUnit/non-Playwright cases (allure-playwright already writes native results!)
    if (c.browser) continue;
    const id = crypto.createHash("sha256").update(c.key).digest("hex");
    const status = c.status === "passed" ? "passed" : c.status === "failed" ? "failed" : c.status === "flaky" ? "broken" : "skipped";
    const payload = {
      uuid: id,
      historyId: id,
      fullName: c.key,
      name: c.title,
      status,
      statusDetails: {
        flaky: c.retried,
        message: c.errorMessage ?? "",
      },
      labels: [
        { name: "suite", value: c.module },
        { name: "tag", value: c.priority },
        ...c.sources.map((s) => ({ name: "parentSuite", value: s })),
      ],
      start: Date.now() - Math.max(0, c.durationMs),
      stop: Date.now(),
    };
    fs.writeFileSync(path.join(allureResultsDir, `${id}-result.json`), JSON.stringify(payload), "utf8");
  }
}

function parseListFlags(args: string[], flag: string): { name: string; path: string }[] {
  const out: { name: string; path: string }[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && args[i + 1]) {
      const val = args[i + 1];
      const eq = val.indexOf("=");
      if (eq > 0) {
        out.push({ name: val.slice(0, eq), path: path.resolve(val.slice(eq + 1)) });
      }
      i += 1;
    }
  }
  return out;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const flagVal = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };
  const hasFlag = (flag: string): boolean => args.includes(flag);

  const reportsDir = path.resolve(flagVal("--reports-dir") ?? path.join(AUTOMATION_ROOT, "reports"));
  const emailOutDir = path.resolve(flagVal("--email-dir") ?? path.join(reportsDir, "email"));
  const pagesOutDir = flagVal("--pages-out") ? path.resolve(flagVal("--pages-out")!) : path.join(reportsDir, "pages-site");
  const jobsJson = flagVal("--jobs-json");
  const skipEmail = hasFlag("--skip-email");
  const dryRun = hasFlag("--email-dry-run") || !hasFlag("--send-email");
  const enforce = hasFlag("--enforce");

  const pwSources = parseListFlags(args, "--playwright");
  if (pwSources.length === 0) {
    const defaultPw = path.join(reportsDir, "playwright-results.json");
    if (fs.existsSync(defaultPw)) pwSources.push({ name: "playwright", path: defaultPw });
  }

  const junitSources = parseListFlags(args, "--junit");
  if (junitSources.length === 0) {
    for (const [name, fname] of [
      ["backend", "backend-junit.xml"],
      ["frontend", "frontend-junit.xml"],
      ["trading-safety", "trading-safety-junit.xml"],
      ["security", "security-junit.xml"],
      ["matrix", "matrix-schema-junit.xml"],
    ]) {
      const p = path.join(reportsDir, fname);
      if (fs.existsSync(p)) junitSources.push({ name, path: p });
    }
  }

  const perfJson = path.join(reportsDir, "performance-metrics.json");
  const secJson = fs.existsSync(path.join(reportsDir, "security-summary.json"))
    ? path.join(reportsDir, "security-summary.json")
    : path.join(reportsDir, "security", "security-summary.json");

  const data = aggregateTestResults({
    playwrightFiles: pwSources,
    junitFiles: junitSources,
    perfJsonPath: fs.existsSync(perfJson) ? perfJson : undefined,
    securityJsonPath: fs.existsSync(secJson) ? secJson : undefined,
  });

  const jobs = parseJobsJson(jobsJson);
  generateRtmAndMatrices(data, reportsDir, hasFlag("--sync-docs") ? path.join(REPO_ROOT, "docs", "testing") : undefined);
  const charts = await generateStaticCharts(data, path.join(reportsDir, "charts"));
  const { generatedFiles } = generateAllReports(data, reportsDir, charts, jobs);

  // Merge JUnit test results into Allure results & preserve Allure history across runs!
  const allureResults = path.join(reportsDir, "allure-results");
  exportNonPlaywrightCasesToAllure(data.cases, allureResults);

  const historySeed = flagVal("--allure-history") ?? path.join(reportsDir, "allure-history");
  if (fs.existsSync(historySeed) && fs.statSync(historySeed).isDirectory()) {
    fs.cpSync(historySeed, path.join(allureResults, "history"), { recursive: true });
  }

  if (fs.existsSync(allureResults) && fs.readdirSync(allureResults).length > 0) {
    spawnSync("npx", ["allure", "generate", allureResults, "-o", path.join(reportsDir, "allure-html"), "--clean"], {
      cwd: AUTOMATION_ROOT,
      stdio: "inherit",
    });
  }

  preparePagesSite({ reportsDir, outputDir: pagesOutDir, jobsJson });

  if (!skipEmail) {
    const res = await dispatchQaReportEmail({
      data,
      candidateAttachments: generatedFiles.filter((f) => !f.endsWith(".png")),
      charts,
      jobs,
      dryRun,
      reportsDir: emailOutDir,
    });
    console.log(JSON.stringify({ decision: data.qualityGate.decision, qa_delivery: res.status }));
  } else {
    console.log(JSON.stringify({ decision: data.qualityGate.decision, executed: data.totals.executed }));
  }

  if (enforce && data.qualityGate.decision !== "GO") return 1;
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
