import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { LoginPage } from "../../src/pages/loginPage";
import { DashboardPage } from "../../src/pages/dashboardPage";

test.describe("Sanity Suite — Route Protection, Navigation & Error-Free Workspace Flows", () => {
  test(
    "TC-SANITY-001 | Unauthenticated protected route shows sign-in gate and validates empty credentials",
    tagCase({
      tcId: "TC-SANITY-001",
      reqId: "FR-1.1",
      module: "Sanity",
      priority: "P1",
      suites: ["sanity", "ui", "negative", "e2e"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "san-001");
      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      const login = new LoginPage(page);

      await page.goto("/portfolio/active", { waitUntil: "domcontentloaded" });
      await expect(login.heading).toBeVisible();
      await login.submit();
      await expect(login.email).toBeFocused();
      expect(await login.email.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);

      await login.expectNoRuntimeErrors();
      await ctx.close();
    },
  );

  test(
    "TC-SANITY-002 | Navigate core modules (Backtesting, Algo Trade, Portfolio, Risk, Settings, Health) cleanly",
    tagCase({
      tcId: "TC-SANITY-002",
      reqId: "UI-NAV",
      module: "Sanity",
      priority: "P0",
      suites: ["sanity", "ui", "positive"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "san-002");
      const trader = await bootstrapVerifiedTrader(stack, "san");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      const dash = new DashboardPage(page);
      await dash.goto("/dashboard");
      await expect(page.getByRole("heading", { name: /BTC sideways/i })).toBeVisible();

      for (const route of [
        { path: "/backtesting", pattern: /BTC options straddle backtest/i },
        { path: "/gold/backtest", pattern: /Gold options straddle backtest/i },
        { path: "/algo-trade", pattern: /Algo & paper trading/i },
        { path: "/portfolio", pattern: /Portfolio|Wallet|Overview/i },
        { path: "/risk", pattern: /Portfolio Risk Center/i },
        { path: "/profile", pattern: /Profile|Settings|Account/i },
        { path: "/system-health", pattern: /System Health|Connections/i },
      ]) {
        await page.goto(route.path, { waitUntil: "domcontentloaded" });
        await expect(page.locator("#workspace")).toBeVisible();
        await expect(page.locator("#workspace")).toContainText(route.pattern);
      }

      await dash.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
