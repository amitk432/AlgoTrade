import { defineConfig } from "@playwright/test";
import path from "node:path";
import { resolveBrowserProfile } from "./config/browser_config";
import { loadEnvConfig } from "./src/core/environmentGuard";

const envCfg = loadEnvConfig();
const profile = resolveBrowserProfile();
const isCI = Boolean(process.env.CI);
const includeVisual = process.env.QA_VISUAL === "1";
const reportDir = process.env.QA_REPORT_DIR ?? path.join(__dirname, "reports");

export default defineConfig({
  testDir: "./tests",
  testIgnore: includeVisual ? [] : ["**/visual/**"],
  outputDir: path.join(__dirname, "test-results"),
  snapshotPathTemplate: "{testDir}/{testFileDir}/{testFileName}-snapshots/{arg}-{projectName}-{platform}{ext}",
  timeout: envCfg.timeouts.workerJobMs,
  expect: {
    timeout: 12_000,
  },
  fullyParallel: false,
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : isCI ? 2 : 2,
  retries: isCI ? 1 : 0,
  forbidOnly: isCI,
  reporter: [
    ["list"],
    ["html", { outputFolder: path.join(reportDir, "playwright-html"), open: "never" }],
    ["json", { outputFile: path.join(reportDir, "playwright-results.json") }],
    ["junit", { outputFile: path.join(reportDir, "junit-results.xml") }],
    [
      "allure-playwright",
      {
        resultsDir: path.join(reportDir, "allure-results"),
        detail: true,
        suiteTitle: true,
      },
    ],
    ...(process.env.QA_UI_BLOB === "1"
      ? ([["blob", { outputDir: path.join(reportDir, "blob-report") }]] as [["blob", { outputDir: string }]])
      : []),
  ],
  use: {
    baseURL: envCfg.webUrl,
    actionTimeout: envCfg.timeouts.actionMs,
    navigationTimeout: envCfg.timeouts.navigationMs,
    viewport: profile.viewport,
    deviceScaleFactor: profile.deviceScaleFactor,
    reducedMotion: profile.reducedMotion,
    serviceWorkers: "block",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: profile.name,
      use: {
        ...(profile.useDevicePreset ?? {}),
        browserName: profile.browser === "chrome" ? "chromium" : profile.browser,
        ...(profile.browser === "chrome" ? { channel: "chrome" } : {}),
        headless: profile.headless,
        viewport: profile.viewport,
        deviceScaleFactor: profile.deviceScaleFactor,
        reducedMotion: profile.reducedMotion,
        ...(profile.browser === "chromium" || profile.browser === "chrome"
          ? {
              launchOptions: {
                args: [
                  "--use-gl=angle",
                  "--use-angle=swiftshader-webgl",
                  "--enable-webgl",
                  "--ignore-gpu-blocklist",
                ],
              },
            }
          : {}),
      },
    },
  ],
});
