import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { buildSyntheticAlgoStrategy } from "../../src/factories/dataFactory";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";

test.describe("Reliability — Transient 503 Recovery & Atomic Emergency Stop", () => {
  test(
    "TC-REL-001 | Transient 503 on Risk API preserves session token & Retry Connection recovers UI cleanly",
    tagCase({
      tcId: "TC-REL-001",
      reqId: "NFR-3",
      module: "Reliability",
      priority: "P1",
      suites: ["reliability", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "rel-ui");
      const trader = await bootstrapVerifiedTrader(stack, "rel");
      await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      let failSession = false;
      await page.route("**/api/portfolio/**", async (route) => {
        return route.fulfill({ status: 503, json: { detail: "Simulated transient outage" } });
      });
      await page.route("**/api/auth/session", async (route) => {
        if (failSession) {
          return route.fulfill({ status: 503, json: { detail: "Simulated session outage" } });
        }
        return route.continue();
      });

      await page.goto("/risk", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Failed to load portfolio risk metrics")).toBeVisible();

      failSession = true;
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("button", { name: "Retry connection" })).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("auth_token"))).toBe(trader.accessToken);

      failSession = false;
      await page.getByRole("button", { name: "Retry connection" }).click();
      await expect(page.getByRole("heading", { name: "Portfolio Risk Center" })).toBeVisible();

      await trader.client.raw.dispose();
      await ctx.close();
    },
  );

  test(
    "TC-REL-002 | Emergency Stop pauses all active Algos atomically without terminating active trader sessions",
    tagCase({
      tcId: "TC-REL-002",
      reqId: "FR-6.4",
      module: "Reliability",
      priority: "P0",
      suites: ["reliability", "trading_safety", "api"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "rel-stop");
      const trader = await bootstrapVerifiedTrader(stack, "relstop");

      const a1 = await trader.client.algo.create(buildSyntheticAlgoStrategy({ name: "Active Stop 1" }));
      const a2 = await trader.client.algo.create(buildSyntheticAlgoStrategy({ name: "Active Stop 2" }));
      await trader.client.algo.toggle(a1.id);
      await trader.client.algo.toggle(a2.id);

      const stop = await trader.client.algo.emergencyStop();
      expect(stop.status()).toBe(200);
      const stopBody = await stop.json();
      expect(stopBody.paused_count).toBeGreaterThanOrEqual(2);

      const list = await trader.client.algo.list();
      expect(list.algos.every((a) => !a.is_active)).toBe(true);
      expect((await trader.client.auth.session()).role).toBe("user");

      await trader.client.raw.dispose();
    },
  );
});
