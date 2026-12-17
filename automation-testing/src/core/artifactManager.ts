import fs from "node:fs";
import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { AUTOMATION_ROOT } from "./environmentGuard";
import { redactSecrets } from "./testLogger";

export const REPORTS_DIR = path.join(AUTOMATION_ROOT, "reports");
export const ARTIFACTS_DIR = path.join(AUTOMATION_ROOT, "artifacts");

export function ensureReportDirs(): void {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.mkdirSync(path.join(REPORTS_DIR, "allure-results"), { recursive: true });
}

export async function attachSanitizedText(testInfo: TestInfo, name: string, content: string): Promise<void> {
  await testInfo.attach(name, {
    body: Buffer.from(redactSecrets(content), "utf8"),
    contentType: "text/plain",
  });
}

export async function attachJson(testInfo: TestInfo, name: string, data: unknown): Promise<void> {
  await testInfo.attach(name, {
    body: Buffer.from(redactSecrets(JSON.stringify(data, null, 2)), "utf8"),
    contentType: "application/json",
  });
}
