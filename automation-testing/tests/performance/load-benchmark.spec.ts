import path from "node:path";
import { expect, test } from "../../src/fixtures/tradingFixture";
import { AUTOMATION_ROOT } from "../../src/core/environmentGuard";
import { recordOutcome, tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { runAutocannonSuite } from "../../performance/loadBenchmark";

test.describe("Performance & API Latency Benchmarks (Autocannon P95 <= 500ms)", () => {
  test(
    "TC-PERF-001 | Autocannon read-API benchmark achieves zero errors and P95 <= 500ms across core endpoints",
    tagCase({
      tcId: "TC-PERF-001",
      reqId: "PERF-01",
      module: "Performance",
      priority: "P1",
      suites: ["performance", "api"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "perf");
      const trader = await bootstrapVerifiedTrader(stack, "perf");
      await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");

      const outJsonPath = path.join(AUTOMATION_ROOT, "reports", "performance-metrics.json");
      const outHtmlPath = path.join(AUTOMATION_ROOT, "reports", "Performance_Report.html");

      const results = await runAutocannonSuite({
        apiBaseUrl: stack.apiBaseUrl,
        bearerToken: trader.accessToken,
        outJsonPath,
        outHtmlPath,
        durationSec: 2,
        connections: 4,
      });

      for (const r of results) {
        expect(r.errors, `HTTP socket errors on ${r.endpoint}`).toBe(0);
        expect(r.non2xx, `Non-2xx responses on ${r.endpoint}`).toBe(0);
        expect(r.latencyP95Ms, `P95 exceeded 500ms on ${r.endpoint}`).toBeLessThanOrEqual(500);
      }

      const algosMetric = results.find((r) => r.endpoint === "/api/algos")!;
      recordOutcome(
        "TC-PERF-001",
        `Autocannon /api/algos RPS=${algosMetric.requestsPerSecMean}, P95=${algosMetric.latencyP95Ms}ms (limit <=500ms)`,
      );
      await trader.client.raw.dispose();
    },
  );
});
