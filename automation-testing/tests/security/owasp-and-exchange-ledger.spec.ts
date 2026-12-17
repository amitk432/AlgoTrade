import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../src/fixtures/tradingFixture";
import { AUTOMATION_ROOT, REPO_ROOT } from "../../src/core/environmentGuard";
import { tagCase } from "../../src/core/testMeta";
import { buildSyntheticAlgoStrategy } from "../../src/factories/dataFactory";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";

test.describe("OWASP Probes, Static Secret Hygiene & Exchange Order Ledger Reconciliation", () => {
  test(
    "TC-SEC-001 | Unauthenticated rejections, SQLi/XSS payload validation & profile secret masking",
    tagCase({
      tcId: "TC-SEC-001",
      reqId: "SEC-OWASP",
      module: "Security",
      priority: "P0",
      suites: ["security", "api", "negative"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "sec-owasp");
      const anon = await stack.newApiClient(false);

      for (const [method, urlPath] of [
        ["GET", "/api/algos"],
        ["GET", "/api/gold/options/chain"],
        ["GET", "/api/portfolio/overview"],
        ["POST", "/api/algos/emergency-stop"],
      ] as const) {
        const noAuth = await anon.raw.request(method, urlPath, { includeAuth: false });
        expect([401, 403]).toContain(noAuth.status());
        const badAuth = await anon.raw.request(method, urlPath, {
          headers: { Authorization: "Bearer invalid-token-xyz" },
          includeAuth: false,
        });
        expect([401, 403]).toContain(badAuth.status());
      }

      const trader = await bootstrapVerifiedTrader(stack, "sec");
      const sqliRes = await trader.client.algo.createRaw(
        buildSyntheticAlgoStrategy({
          name: "<script>alert(1)</script> OR 1=1;--",
          entry_time_ist: "'; DROP TABLE users;--",
        }),
      );
      expect(sqliRes.status()).toBe(422);

      const profileText = await (await trader.client.profile.get()).text();
      expect(profileText).not.toContain("delta_api_secret");
      expect(profileText).not.toContain("nvidia_api_key");

      await anon.raw.dispose();
      await trader.client.raw.dispose();
    },
  );

  test(
    "TC-SEC-002 | Static secret scan verifies zero real NIM keys, private keys, or AWS secrets in source",
    tagCase({
      tcId: "TC-SEC-002",
      reqId: "SEC-SECRETS",
      module: "Security",
      priority: "P0",
      suites: ["security", "privacy"],
    }),
    async () => {
      const patterns = [
        /nvapi-[A-Za-z0-9_-]{30,}/,
        /AIza[0-9A-Za-z-_]{35}/,
        /AKIA[0-9A-Z]{16}/,
        /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
      ];
      const dirs = [
        path.join(REPO_ROOT, "backend", "app"),
        path.join(REPO_ROOT, "frontend", "src"),
        path.join(AUTOMATION_ROOT, "src"),
        path.join(AUTOMATION_ROOT, "config"),
      ];
      const walk = (d: string): string[] => {
        if (!fs.existsSync(d)) return [];
        return fs.readdirSync(d, { withFileTypes: true }).flatMap((ent) => {
          const full = path.join(d, ent.name);
          if (ent.isDirectory()) return walk(full);
          return /\.(ts|tsx|py|json|yml|yaml|html)$/i.test(ent.name) ? [full] : [];
        });
      };

      for (const dir of dirs) {
        for (const file of walk(dir)) {
          const content = fs.readFileSync(file, "utf8");
          for (const pat of patterns) {
            expect(pat.test(content), `Potential live secret leaked in ${file}`).toBe(false);
          }
        }
      }
    },
  );

  test(
    "TC-EXEC-LEDGER-001 | Lost HTTP exchange response reconciles partial fill & enforces Close Only reduce_only orders",
    tagCase({
      tcId: "TC-EXEC-LEDGER-001",
      reqId: "FR-5.3",
      module: "Security",
      priority: "P0",
      suites: ["security", "trading_safety", "integration"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "ledger");
      const trader = await bootstrapVerifiedTrader(stack, "ledger");
      await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");
      await trader.client.profile.setTradingMode("live", "ENABLE LIVE TRADING");

      // Simulate dropped socket after 40% partial fill on Delta exchange!
      stack.mockExternal.deltaOrderOutcome = "partial_lost_response";
      const lostRes = await trader.client.portfolio.placeOrder({
        product_id: 200101,
        side: "sell",
        size: 100,
        order_type: "limit_order",
        limit_price: 155,
        reduce_only: false,
      });
      expect(lostRes.status()).toBe(502);

      // Verify order was recorded in mock exchange ledger with 40 filled / 60 unfilled
      expect(stack.mockExternal.ordersByClientId.size).toBe(1);
      const [recorded] = Array.from(stack.mockExternal.ordersByClientId.values());
      expect(Number(recorded.size) - Number(recorded.unfilled_size)).toBe(40);

      // Switch to Close Only -> opening order blocked (403), reduce-only close succeeds (201)!
      await trader.client.profile.setTradingMode("close_only");
      stack.mockExternal.deltaOrderOutcome = "filled";

      const blockedOpen = await trader.client.portfolio.placeOrder({
        product_id: 200101,
        side: "sell",
        size: 20,
        order_type: "limit_order",
        limit_price: 155,
        reduce_only: false,
      });
      expect(blockedOpen.status()).toBe(403);

      const reduceClose = await trader.client.portfolio.placeOrder({
        product_id: 200101,
        side: "buy",
        size: 40,
        order_type: "limit_order",
        limit_price: 155,
        reduce_only: true,
      });
      expect(reduceClose.status()).toBe(201);

      await trader.client.raw.dispose();
    },
  );
});
