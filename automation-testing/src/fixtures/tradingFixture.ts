import { test as base, type Browser, type BrowserContext } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { VIEWPORTS } from "../../config/browser_config";
import { createIsolatedContext } from "../core/browserFactory";
import { assertSafeDataDir, AUTOMATION_ROOT, createIsolatedRunDir, REPO_ROOT } from "../core/environmentGuard";
import { ensureReportDirs } from "../core/artifactManager";
import { TestLogger } from "../core/testLogger";
import { ApiClient } from "../api/apiClient";
import { AlgoClient } from "../api/algoClient";
import { AuthClient } from "../api/authClient";
import { BacktestClient } from "../api/backtestClient";
import { DashboardClient } from "../api/dashboardClient";
import { GoldClient } from "../api/goldClient";
import { PortfolioClient } from "../api/portfolioClient";
import { ProfileClient } from "../api/profileClient";
import { SystemClient } from "../api/systemClient";
import { SqliteInspector } from "../db/sqliteInspector";
import { MockExchangeAndNimServer } from "../mocks/mockExchangeAndNim";

export interface StackClients {
  raw: ApiClient;
  auth: AuthClient;
  algo: AlgoClient;
  backtest: BacktestClient;
  gold: GoldClient;
  portfolio: PortfolioClient;
  profile: ProfileClient;
  dashboard: DashboardClient;
  system: SystemClient;
}

export interface StackOptions {
  withWeb?: boolean;
  withMockExternal?: boolean;
  operatorTradingMode?: "disconnected" | "read_only" | "close_only" | "live";
  extraBackendEnv?: Record<string, string>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

function resolvePythonBin(): string {
  if (process.env.QA_PYTHON && fs.existsSync(process.env.QA_PYTHON)) {
    return process.env.QA_PYTHON;
  }
  const venvPy = path.join(REPO_ROOT, "backend", ".venv", "bin", "python");
  if (fs.existsSync(venvPy)) return venvPy;
  return "python3";
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close(() => resolve(addr.port));
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status >= 200 && res.status < 500) return;
    } catch {
      // Wait for listener bind
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for isolated server at ${url}`);
}

export class IsolatedAlgoStack {
  public readonly log = new TestLogger("IsolatedAlgoStack");
  public readonly dataDir: string;
  public readonly dbPath: string;
  public readonly operatorToken: string;
  public apiPort = 0;
  public webPort = 0;
  public readonly mockExternal = new MockExchangeAndNimServer();

  private apiProc: ChildProcess | null = null;
  private webProc: ChildProcess | null = null;
  private staticWebServer: http.Server | null = null;
  private started = false;

  constructor(private readonly namePrefix: string) {
    this.dataDir = createIsolatedRunDir(namePrefix);
    assertSafeDataDir(this.dataDir);
    this.dbPath = path.join(this.dataDir, "algo_qa.db");
    // Ephemeral per-run token generated at runtime (never a static secret in source control)
    this.operatorToken = `qa-op-${crypto.randomBytes(12).toString("hex")}`;
  }

  get apiBaseUrl(): string {
    return `http://127.0.0.1:${this.apiPort}`;
  }

  get webBaseUrl(): string {
    return `http://127.0.0.1:${this.webPort}`;
  }

  sqlite(): SqliteInspector {
    return new SqliteInspector(this.dbPath);
  }

  async start(opts: StackOptions = {}): Promise<void> {
    if (this.started) return;
    this.started = true;

    const withWeb = opts.withWeb ?? true;
    const withMockExternal = opts.withMockExternal ?? true;
    if (withMockExternal) {
      await this.mockExternal.start();
    }

    this.apiPort = await getFreePort();
    const backendDir = path.join(REPO_ROOT, "backend");
    const pythonBin = resolvePythonBin();
    const authSecret = crypto.randomBytes(24).toString("hex");
    const dbUrl = `sqlite+aiosqlite:///${this.dbPath}`;

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONPATH: backendDir,
      DATABASE_URL: dbUrl,
      DIRECT_URL: "",
      API_TOKEN: this.operatorToken,
      AUTH_SECRET: authSecret,
      DELTA_API_KEY: "",
      DELTA_API_SECRET: "",
      DELTA_CREDENTIALS_PATH: path.join(this.dataDir, "delta-creds"),
      DELTA_URL: withMockExternal ? this.mockExternal.baseUrl : "http://127.0.0.1:1",
      DELTA_WS_URL: "ws://127.0.0.1:1",
      NVIDIA_NIM_API_KEY: "",
      NVIDIA_NIM_CREDENTIALS_PATH: path.join(this.dataDir, "nim-creds"),
      NVIDIA_NIM_URL: withMockExternal ? this.mockExternal.nimBaseUrl : "http://127.0.0.1:1/v1",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_SECRET_KEY: "",
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
      SMTP_HOST: "",
      DEV_EMAIL_OTP: "true",
      SMTP_PORT: "587",
      SMTP_USER: "",
      SMTP_PASSWORD: "",
      SMTP_FALLBACK_HOST: "",
      REDIS_URL: "redis://127.0.0.1:1/0",
      OPERATOR_TRADING_MODE: opts.operatorTradingMode ?? "disconnected",
      BACKTEST_DATA_SOURCE: "local",
      BACKTEST_EXPORT_DIR: path.join(this.dataDir, "exports"),
      GOLD_DATA_DIR: path.join(this.dataDir, "gold-data"),
      ...(opts.extraBackendEnv ?? {}),
    };

    fs.mkdirSync(path.join(this.dataDir, "exports"), { recursive: true });
    fs.mkdirSync(path.join(this.dataDir, "gold-data"), { recursive: true });

    // Initialize WAL SQLite schema cleanly via SQLAlchemy Base.metadata.create_all
    const initScript = [
      "import asyncio",
      "from app.db.base import Base",
      "from app.db.database import engine",
      "import app.main",
      "async def run():",
      "    async with engine.begin() as conn:",
      "        await conn.exec_driver_sql('PRAGMA journal_mode=WAL')",
      "        await conn.exec_driver_sql('PRAGMA foreign_keys=ON')",
      "        await conn.run_sync(Base.metadata.create_all)",
      "    await engine.dispose()",
      "asyncio.run(run())",
    ].join("\n");

    const initRes = spawnSync(pythonBin, ["-c", initScript], {
      cwd: backendDir,
      env,
      encoding: "utf8",
    });
    if (initRes.status !== 0) {
      throw new Error(`SQLite schema init failed: ${initRes.stderr || initRes.stdout}`);
    }

    const apiLogPath = path.join(this.dataDir, "uvicorn.log");
    const apiLogFd = fs.openSync(apiLogPath, "w");
    this.apiProc = spawn(
      pythonBin,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(this.apiPort), "--log-level", "warning"],
      { cwd: backendDir, env, stdio: ["ignore", apiLogFd, apiLogFd] },
    );
    fs.closeSync(apiLogFd);
    await waitForHttpReady(`${this.apiBaseUrl}/api/health`, 30_000);

    if (withWeb) {
      const distDir = path.join(REPO_ROOT, "frontend", "dist");
      if (fs.existsSync(path.join(distDir, "index.html"))) {
        await this.startDistProxyServer(distDir);
      } else {
        await this.startViteDevServer();
      }
    }
  }

  private async startDistProxyServer(distDir: string): Promise<void> {
    this.webPort = await getFreePort();
    const apiPort = this.apiPort;

    this.staticWebServer = http.createServer((req, res) => {
      const urlPath = (req.url ?? "/").split("?")[0];
      if (urlPath === "/health" || urlPath === "/api" || urlPath.startsWith("/api/")) {
        const proxyReq = http.request(
          {
            hostname: "127.0.0.1",
            port: apiPort,
            path: req.url,
            method: req.method,
            headers: req.headers,
          },
          (proxyRes) => {
            res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
            proxyRes.pipe(res);
          },
        );
        proxyReq.on("error", () => {
          if (!res.headersSent) res.writeHead(502, { "content-type": "application/json" });
          res.end(JSON.stringify({ detail: "Upstream QA backend unavailable" }));
        });
        req.pipe(proxyReq);
        return;
      }

      const relPath = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const candidate = path.resolve(distDir, relPath);
      const safeFile =
        candidate.startsWith(distDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()
          ? candidate
          : path.join(distDir, "index.html");
      const ext = path.extname(safeFile).toLowerCase();
      res.writeHead(200, { "content-type": MIME_TYPES[ext] ?? "application/octet-stream" });
      fs.createReadStream(safeFile).pipe(res);
    });

    await new Promise<void>((resolve) => {
      this.staticWebServer!.listen(this.webPort, "127.0.0.1", () => resolve());
    });
  }

  private async startViteDevServer(): Promise<void> {
    this.webPort = await getFreePort();
    const frontendDir = path.join(REPO_ROOT, "frontend");
    const webLogPath = path.join(this.dataDir, "vite.log");
    const webLogFd = fs.openSync(webLogPath, "w");
    this.webProc = spawn(
      "npx",
      ["vite", "--host", "127.0.0.1", "--port", String(this.webPort), "--strictPort"],
      {
        cwd: frontendDir,
        env: { ...process.env, BACKEND_URL: this.apiBaseUrl },
        stdio: ["ignore", webLogFd, webLogFd],
      },
    );
    fs.closeSync(webLogFd);
    await waitForHttpReady(this.webBaseUrl, 45_000);
  }

  async newApiClient(withOperatorAuth = false): Promise<StackClients> {
    const raw = await ApiClient.create(this.apiBaseUrl, withOperatorAuth ? this.operatorToken : undefined);
    return {
      raw,
      auth: new AuthClient(raw),
      algo: new AlgoClient(raw),
      backtest: new BacktestClient(raw),
      gold: new GoldClient(raw),
      portfolio: new PortfolioClient(raw),
      profile: new ProfileClient(raw),
      dashboard: new DashboardClient(raw),
      system: new SystemClient(raw),
    };
  }

  async openUiContext(
    browser: Browser,
    viewport?: { width: number; height: number },
  ): Promise<BrowserContext> {
    const opts = viewport ? { viewport } : { viewport: VIEWPORTS.desktop1440 };
    return createIsolatedContext(browser, this.webBaseUrl, opts);
  }

  async stop(preserveOnFailure = false): Promise<void> {
    if (this.staticWebServer) {
      await new Promise<void>((resolve) => this.staticWebServer!.close(() => resolve()));
      this.staticWebServer = null;
    }
    const procs = [this.webProc, this.apiProc].filter(Boolean) as ChildProcess[];
    for (const p of procs) {
      if (!p.killed) p.kill("SIGTERM");
    }
    await new Promise((r) => setTimeout(r, 250));
    for (const p of procs) {
      if (p.exitCode === null) p.kill("SIGKILL");
    }
    await this.mockExternal.stop();
    if (!preserveOnFailure) {
      fs.rmSync(this.dataDir, { recursive: true, force: true });
    } else {
      this.log.warn(`Preserved failed run dir at ${this.dataDir}`);
    }
  }
}

export interface TradingFixtures {
  createIsolatedStack: (opts?: StackOptions, prefix?: string) => Promise<IsolatedAlgoStack>;
}

export const test = base.extend<TradingFixtures>({
  createIsolatedStack: async ({}, use, testInfo) => {
    ensureReportDirs();
    const stacks: IsolatedAlgoStack[] = [];
    const factory = async (opts: StackOptions = {}, prefix = "stack"): Promise<IsolatedAlgoStack> => {
      const s = new IsolatedAlgoStack(prefix);
      stacks.push(s);
      await s.start(opts);
      return s;
    };
    await use(factory);
    const failed = testInfo.status !== testInfo.expectedStatus;
    for (const s of stacks) {
      await s.stop(failed);
    }
  },
});

export { expect } from "@playwright/test";
export { AUTOMATION_ROOT, REPO_ROOT };
