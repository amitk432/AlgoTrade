import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { DashboardPage } from "../../src/pages/dashboardPage";

test.describe("Dashboard Market Monitor, Archive Coverage Modal & Live Ticker", () => {
  test(
    "TC-DASH-UI-001 | Dashboard asset switcher toggles BTC vs Gold, Archive modal restores focus on Escape, and 360px header fits",
    tagCase({
      tcId: "TC-DASH-UI-001",
      reqId: "FR-2.1",
      module: "Dashboard",
      priority: "P1",
      suites: ["dashboard", "ui", "responsive"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "dash-ui");
      const trader = await bootstrapVerifiedTrader(stack, "dash");

      const ctx = await stack.openUiContext(browser, { width: 1280, height: 800 });
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      const dash = new DashboardPage(page);
      await dash.goto("/dashboard");

      await expect(page.getByRole("button", { name: /^Theme: / })).toHaveCount(1);
      await expect(page.getByRole("heading", { name: /BTC sideways/i })).toBeVisible();

      await dash.switchMarketMonitor("Gold");
      await expect(page.getByRole("heading", { name: /BTC sideways/i })).toHaveCount(0);

      await dash.switchMarketMonitor("BTC");

      // Modal open + Escape closes + returns focus to trigger
      const opener = page.getByRole("button", { name: "Inspect archive coverage" });
      await opener.focus();
      await opener.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await expect(page.getByRole("dialog")).not.toContainText(/Delta Ticks|Deribit|1m Candles|Hybrid/i);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(opener).toBeFocused();

      // Header remains bounded at 360px mobile viewport
      await page.setViewportSize({ width: 360, height: 800 });
      const profileBtn = page.getByRole("button", { name: "Account and API key settings" });
      const box = await profileBtn.boundingBox();
      expect(box).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(360);

      await dash.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );

  test(
    "TC-DASH-API-001 | Dashboard ticker & summary endpoints serve isolated mock spot prices cleanly",
    tagCase({
      tcId: "TC-DASH-API-001",
      reqId: "FR-2.1",
      module: "Dashboard",
      priority: "P1",
      suites: ["dashboard", "api"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "dash-api");
      const trader = await bootstrapVerifiedTrader(stack, "dashapi");

      const tickerRes = await trader.client.dashboard.ticker();
      expect(tickerRes.status()).toBe(200);
      const ticker = await tickerRes.json();
      expect(ticker).toHaveProperty("btc_spot_usd");
      expect(ticker).toHaveProperty("xaut_spot_usd");

      const summaryRes = await trader.client.dashboard.summary();
      expect(summaryRes.status()).toBe(200);
      const summary = await summaryRes.json();
      expect(summary.profile.trading_mode).toBeDefined();
      expect(summary.algo_summary.total_algos).toBe(0);

      await trader.client.raw.dispose();
    },
  );
});
