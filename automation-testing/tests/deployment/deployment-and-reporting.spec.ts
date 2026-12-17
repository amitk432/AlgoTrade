import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import type { ConsolidatedReportData } from "../../reporting/aggregateResults";
import { generateStaticCharts } from "../../reporting/generateCharts";
import { generateRtmAndMatrices } from "../../reporting/generateRtm";
import { generateAllReports } from "../../reporting/generateSummary";
import { preparePagesSite } from "../../reporting/preparePagesSite";
import { assertAttachmentsSafe, safeCsvCell, sanitizeText } from "../../reporting/sanitizeArtifacts";
import { buildEmailSubject, dispatchQaReportEmail, validateEmailList } from "../../reporting/sendEmail";

test.describe("Quality Reporting, Glass Email Template Integrity, Sanitization & GitHub Pages Build", () => {
  test(
    "TC-DEP-001 | Generates sanitized HTML/CSV/RTM/PNG Glass infographics, Pages bundle & dry-run EML without unsubstituted tokens or leaked secrets",
    tagCase({
      tcId: "TC-DEP-001",
      reqId: "CI-REPORT-01",
      module: "Deployment",
      priority: "P0",
      suites: ["deployment", "reporting", "security"],
    }),
    async () => {
      const tmpDir = fs.mkdtempSync("/tmp/delta-rep-unit-");
      try {
        const sample: ConsolidatedReportData = {
          projectName: "Delta Research — Options & Gold Trading Desk",
          environment: "ci",
          buildVersion: "2026.12.17",
          commitSha: "abcdef1234567",
          githubRunId: "998877",
          runAttempt: "1",
          deploymentId: "dep-998",
          deploymentStatus: "success",
          workflow: "CI — PR & Main Validation",
          branch: "main",
          executedAtIst: "17 Dec 2026 12:30:00 IST",
          generatedAt: new Date().toISOString(),
          pagesUrl: "https://amitk432.github.io/AlgoTrade/",
          totals: {
            discovered: 2,
            executed: 2,
            passed: 2,
            failed: 0,
            flaky: 0,
            skipped: 0,
            blocked: 0,
            retried: 0,
            passRatePct: 100,
            flakyRatePct: 0,
            completionRatePct: 100,
          },
          byPriority: {
            P0: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
            P1: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
          },
          byModule: {
            Financial: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
            AlgoTrading: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
          },
          bySuite: {
            financial: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
            smoke: { total: 1, passed: 1, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
          },
          byBrowser: {
            chromium: { total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0, blocked: 0 },
          },
          sources: {
            playwright: { state: "available", counts: { total: 2, passed: 2, failed: 0, flaky: 0, skipped: 0, blocked: 0 } },
          },
          cases: [
            {
              key: "chromium::financial::TC-FEE-001",
              tcId: "TC-FEE-001",
              reqId: "BR-FEE-01",
              module: "Financial",
              priority: "P0",
              browser: "chromium",
              title: "Verify exact decimal option fees with nvapi-leaktestsecret9999999",
              status: "passed",
              durationMs: 210,
              retried: false,
              tags: ["financial"],
              errorMessage: null,
              measured: [],
              sources: ["playwright"],
            },
            {
              key: "chromium::algo::TC-ALGO-CRUD-001",
              tcId: "TC-ALGO-CRUD-001",
              reqId: "FR-4.1",
              module: "AlgoTrading",
              priority: "P1",
              browser: "chromium",
              title: "Create BTC and Gold straddle algos",
              status: "passed",
              durationMs: 315,
              retried: false,
              tags: ["smoke"],
              errorMessage: null,
              measured: [],
              sources: ["playwright"],
            },
          ],
          qualityGate: {
            decision: "GO",
            softwareGatesPassed: true,
            reasons: [],
            failedP0Count: 0,
            financialFailed: false,
            tradingSafetyFailed: false,
            securityFailed: false,
            passRatePct: 100,
            flakyRatePct: 0,
            completionRatePct: 100,
          },
          performance: null,
          securitySummary: { status: "passed", trivy_secrets: 0, trivy_misconfigurations: 0, advisory_count: 0 },
        };

        generateRtmAndMatrices(sample, tmpDir);
        const charts = await generateStaticCharts(sample, path.join(tmpDir, "charts"));
        const { summaryHtmlPath, generatedFiles } = generateAllReports(sample, tmpDir, charts);

        expect(fs.existsSync(summaryHtmlPath)).toBe(true);
        expect(fs.existsSync(charts.distributionPng)).toBe(true);
        expect(fs.existsSync(charts.modulesPng)).toBe(true);
        expect(fs.existsSync(charts.suitesPng)).toBe(true);

        const pagesIndex = preparePagesSite({ reportsDir: tmpDir, outputDir: path.join(tmpDir, "site") });
        expect(fs.existsSync(pagesIndex)).toBe(true);
        expect(fs.existsSync(path.join(tmpDir, "site", "custom", "index.html"))).toBe(true);
        expect(fs.existsSync(path.join(tmpDir, "site", ".nojekyll"))).toBe(true);

        const rtmText = fs.readFileSync(path.join(tmpDir, "Requirements_Traceability_Matrix.csv"), "utf8");
        expect(rtmText).not.toContain("nvapi-leaktestsecret9999999");

        expect(buildEmailSubject(sample)).toBe("[PASS] Delta Research | Ci QA Report | Build #998877");

        const delivery = await dispatchQaReportEmail({
          data: sample,
          candidateAttachments: generatedFiles.filter((f) => !f.endsWith(".png")),
          charts,
          dryRun: true,
          reportsDir: path.join(tmpDir, "email"),
        });
        expect(delivery.status).toBe("dry-run");
        expect(fs.existsSync(delivery.emlPath)).toBe(true);

        const emailHtml = fs.readFileSync(delivery.htmlPath, "utf8");
        // Verify Glass Infographic template structure preserved, separate Custom & Allure URLs present & ZERO leftover $placeholders
        expect(emailHtml).toContain("Delta Research");
        expect(emailHtml).toContain("https://amitk432.github.io/AlgoTrade/custom/");
        expect(emailHtml).toContain("https://amitk432.github.io/AlgoTrade/allure/");
        expect(emailHtml).toContain("cid:distribution@qa.delta.invalid");
        expect(emailHtml).not.toMatch(/\$(?:workflow|kpi_infographics|live_reports|insight_cards|charts|suites_table|jobs_section)\b/);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
  );

  test(
    "TC-DEP-002 | CSV formula-injection neutralization, recipient header-injection rejection & blocked DB attachment check",
    tagCase({
      tcId: "TC-DEP-002",
      reqId: "SEC-REPORT",
      module: "Deployment",
      priority: "P0",
      suites: ["deployment", "security", "negative"],
    }),
    async () => {
      expect(safeCsvCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
      expect(safeCsvCell("+1+1")).toBe("'+1+1");
      expect(sanitizeText("nvapi-SecretKeyValueShouldNeverAppearInHtml999")).not.toContain("SecretKeyValue");
      expect(() => validateEmailList("qa@example.invalid\nBcc: attacker@evil.invalid")).toThrow();
      expect(() => assertAttachmentsSafe(["/tmp/fake.sqlite"])).toThrow();
    },
  );
});
