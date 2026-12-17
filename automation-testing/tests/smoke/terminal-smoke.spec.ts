import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { LoginPage } from "../../src/pages/loginPage";
import { DashboardPage } from "../../src/pages/dashboardPage";
import { expectSignedInShell } from "../../src/assertions/tradingAssertions";

test.describe("Smoke Suite — Core Health, Theme Controls & Authenticated Terminal Entry", () => {
  test(
    "TC-SMOKE-001 | API health & root readiness return valid strict schema on isolated FastAPI backend",
    tagCase({
      tcId: "TC-SMOKE-001",
      reqId: "BR-QA-DEPLOY",
      module: "Smoke",
      priority: "P0",
      suites: ["smoke", "api", "positive"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "smoke-001");
      const anon = await stack.newApiClient(false);
      const h = await anon.system.healthValidated();
      expect(h.status).toBe("ok");
      expect((await anon.system.rootHealth()).status()).toBe(200);
      expect((await anon.algo.rawList()).status()).toBe(401);
      await anon.raw.dispose();
    },
  );

  test(
    "TC-SMOKE-002 | UI login page renders without uncaught errors and cycles Light/Dark/System theme",
    tagCase({
      tcId: "TC-SMOKE-002",
      reqId: "NFR-2",
      module: "Smoke",
      priority: "P0",
      suites: ["smoke", "ui", "positive"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "smoke-002");
      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      const login = new LoginPage(page);

      await login.open();
      await expect(login.heading).toBeVisible();

      const dash = new DashboardPage(page);
      await dash.theme.switchToNext("Dark");
      await expect(page.locator("html")).toHaveAttribute("data-color", "dark");
      await dash.theme.switchToNext("Light");
      await expect(page.locator("html")).toHaveAttribute("data-color", "light");
      await dash.theme.switchToNext("System");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "system");

      await login.expectNoRuntimeErrors();
      await ctx.close();
    },
  );

  test(
    "TC-SMOKE-003 | Authenticated trader lands on Terminal dashboard with live mock spot ticker",
    tagCase({
      tcId: "TC-SMOKE-003",
      reqId: "FR-1.1",
      module: "Smoke",
      priority: "P0",
      suites: ["smoke", "ui", "positive"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "smoke-003");
      const trader = await bootstrapVerifiedTrader(stack, "smk");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      const login = new LoginPage(page);
      await login.open();
      await login.login(trader.trader.email, trader.trader.passphrase);

      await expectSignedInShell(page, trader.trader.name);
      await expect(page.getByRole("heading", { name: /BTC sideways/i })).toBeVisible();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
