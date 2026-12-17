import { expect, test } from "../../src/fixtures/tradingFixture";
import { recordOutcome, tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";

test.describe("OpenAPI Contract Discovery, Strict Response Schemas & Unauthenticated Route Matrix", () => {
  test(
    "TC-CONTRACT-HEALTH-001 | Public /health and /api/health satisfy strict Zod HealthResponse schema",
    tagCase({
      tcId: "TC-CONTRACT-HEALTH-001",
      reqId: "BR-QA-DEPLOY",
      module: "Contracts",
      priority: "P0",
      suites: ["api", "contract", "positive"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "ctr-health");
      const anon = await stack.newApiClient(false);
      expect((await anon.system.healthValidated()).status).toBe("ok");
      const rootRes = await anon.system.rootHealth();
      expect(rootRes.status()).toBe(200);
      expect(await rootRes.json()).toEqual({ status: "ok" });
      await anon.raw.dispose();
    },
  );

  test(
    "TC-CONTRACT-SESSION-001 | Operator and authenticated Trader sessions conform to strict SessionResponse contract",
    tagCase({
      tcId: "TC-CONTRACT-SESSION-001",
      reqId: "FR-1.1",
      module: "Contracts",
      priority: "P0",
      suites: ["api", "contract", "positive"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "ctr-sess");
      const op = await stack.newApiClient(true);
      const opSess = await op.auth.session();
      expect(opSess.role).toBe("operator");
      expect(opSess.is_operator).toBe(true);
      expect(opSess.execution).toBe(opSess.user.trading_mode);

      const trader = await bootstrapVerifiedTrader(stack, "ctrsess");
      const uSess = await trader.client.auth.session();
      expect(uSess.role).toBe("user");
      expect(uSess.is_operator).toBe(false);
      expect(uSess.execution).toBe(uSess.user.trading_mode);

      await op.raw.dispose();
      await trader.client.raw.dispose();
    },
  );

  test(
    "TC-CONTRACT-OPENAPI-001 | OpenAPI discovers >= 50 documented routes and security-marked routes reject missing Bearer",
    tagCase({
      tcId: "TC-CONTRACT-OPENAPI-001",
      reqId: "NFR-4",
      module: "Contracts",
      priority: "P0",
      suites: ["api", "contract", "security", "negative"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "ctr-openapi");
      const anon = await stack.newApiClient(false);
      const spec = await anon.system.openapi();

      const methods = ["get", "post", "put", "patch", "delete"] as const;
      const discovered: string[] = [];
      const protectedOps: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string }[] = [];

      for (const [routePath, pathItem] of Object.entries(spec.paths)) {
        for (const m of methods) {
          const op = pathItem[m] as { security?: unknown[] } | undefined;
          if (!op) continue;
          const upper = m.toUpperCase() as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
          discovered.push(`${upper} ${routePath}`);
          if (op.security && op.security.length > 0) {
            protectedOps.push({ method: upper, path: routePath });
          }
        }
      }

      expect(discovered.length).toBeGreaterThanOrEqual(50);
      expect(discovered).toContain("GET /health");
      expect(discovered).toContain("POST /api/backtests/btc-atm-straddle/summary");
      expect(discovered).toContain("POST /api/gold/backtest");
      expect(discovered).toContain("POST /api/algos/emergency-stop");
      expect(discovered).toContain("GET /api/portfolio/overview");

      // Every security-declared OpenAPI operation must reject unauthenticated requests with 401/403
      for (const op of protectedOps) {
        const concretePath = op.path.replace(/\{[^}]+\}/g, "1");
        const res = await anon.raw.request(op.method, concretePath, {
          includeAuth: false,
          maxRedirects: 0,
        });
        expect([401, 403], `Expected 401/403 on ${op.method} ${concretePath}, got ${res.status()}`).toContain(
          res.status(),
        );
      }

      recordOutcome(
        "TC-CONTRACT-OPENAPI-001",
        `Verified ${discovered.length} OpenAPI ops; ${protectedOps.length} bearer-guarded routes enforced 401/403`,
      );
      await anon.raw.dispose();
    },
  );
});
