import fs from "node:fs";
import path from "node:path";

export type TestEnvName = "local" | "test" | "ci" | "staging";

export interface EnvConfig {
  name: TestEnvName;
  apiUrl: string;
  webUrl: string;
  managedServer: boolean;
  readOnly: boolean;
  allowDestructiveTestData: boolean;
  timeouts: {
    actionMs: number;
    navigationMs: number;
    workerJobMs: number;
  };
}

export const AUTOMATION_ROOT = path.resolve(__dirname, "..", "..");
export const REPO_ROOT = path.resolve(AUTOMATION_ROOT, "..");

const FORBIDDEN_HOST_MARKERS = [
  "supabase.com",
  "supabase.co",
  "algo.amitkumartech.in",
  "backtest.amitkumartech.in",
  "api.india.delta.exchange",
  "integrate.api.nvidia.com",
];

export function loadEnvConfig(): EnvConfig {
  const envName = (process.env.TEST_ENV ?? "local") as TestEnvName;
  const cfgPath = path.join(AUTOMATION_ROOT, "config", "environments", `${envName}.json`);
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Unknown TEST_ENV=${envName}. Expected one of local | test | ci | staging.`);
  }
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as EnvConfig;
  const normalizedApi = cfg.apiUrl.toLowerCase();
  const normalizedWeb = cfg.webUrl.toLowerCase();
  for (const marker of FORBIDDEN_HOST_MARKERS) {
    if (normalizedApi.includes(marker) || normalizedWeb.includes(marker)) {
      throw new Error(`Refusing non-isolated target host (${marker}) in ${envName}.json`);
    }
  }
  return cfg;
}

export function assertSafeDataDir(candidatePath: string): void {
  const resolved = path.resolve(candidatePath);
  const blockedDirs = [
    path.resolve(REPO_ROOT, "options-data"),
    path.resolve(REPO_ROOT, "gold-data"),
  ];
  for (const blocked of blockedDirs) {
    if (resolved === blocked || resolved.startsWith(`${blocked}${path.sep}`)) {
      throw new Error(`Refusing to target protected repository data directory: ${resolved}`);
    }
  }
  const allowedBase = path.resolve(AUTOMATION_ROOT, ".tmp-runs");
  const isTmp = resolved.startsWith("/tmp/") || resolved.startsWith("/private/tmp/");
  if (!resolved.startsWith(allowedBase) && !isTmp) {
    throw new Error(`Isolated test data dir must reside inside .tmp-runs/ or /tmp/: ${resolved}`);
  }
}

export function createIsolatedRunDir(prefix: string): string {
  const base = path.join(AUTOMATION_ROOT, ".tmp-runs");
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, `${prefix}-`));
  assertSafeDataDir(dir);
  return dir;
}
