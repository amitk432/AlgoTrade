import { defineConfig, devices } from "@playwright/test";

const baseURL = "http://localhost:4173";
if (process.env.UI_BASE_URL && process.env.UI_BASE_URL !== baseURL) {
  throw new Error("Browser automation requires the isolated QA preview at localhost:4173");
}
const reportDir = process.env.QA_UI_REPORT_DIR ?? "../reports";

export default defineConfig({
  webServer: {
    cwd: "../../frontend",
    command: "npm run dev -- --host localhost --port 4173 --strictPort --config ../automation-testing/ui/qa-vite.config.mjs",
    url: baseURL,
    reuseExistingServer: false,
  },
  testDir: "./tests",
  testIgnore: process.env.QA_VISUAL === "1" ? [] : "**/visual/**",
  updateSnapshots: "none",
  timeout: 45000,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [
    ["list"],
    ["html", { outputFolder: `${reportDir}/playwright-html`, open: "never" }],
    ["junit", { outputFile: `${reportDir}/ui-junit.xml` }],
    ["json", { outputFile: `${reportDir}/ui-results.json` }],
    ...(process.env.QA_UI_BLOB === "1"
      ? ([["blob", { outputDir: `${reportDir}/blob-report` }]] as [["blob", { outputDir: string }]])
      : []),
  ],
  use: {
    baseURL,
    serviceWorkers: "block",
    reducedMotion: "reduce",
    actionTimeout: 12000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], channel: process.env.QA_CHROMIUM_CHANNEL } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"], channel: process.env.QA_CHROMIUM_CHANNEL } },
    { name: "mobile-webkit", use: { ...devices["iPhone 13"] } },
  ],
});
