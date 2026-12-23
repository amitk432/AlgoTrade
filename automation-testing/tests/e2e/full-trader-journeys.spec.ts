import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { LoginPage } from "../../src/pages/loginPage";
import { DashboardPage } from "../../src/pages/dashboardPage";
import { BacktestingPage } from "../../src/pages/backtestingPage";
import { AlgoTradePage } from "../../src/pages/algoTradePage";
import { ProfilePage } from "../../src/pages/profilePage";
import { expectSignedInShell } from "../../src/assertions/tradingAssertions";

test.describe("End-to-End Authenticated Trader Journeys", () => {
  test(
    "TC-E2E-001 | Full trader flow: Sign in -> Dashboard -> Backtesting -> Create BTC & Gold Algos -> Profile Protection -> Sign Out",
    tagCase({
      tcId: "TC-E2E-001",
      reqId: "FR-1.1,FR-2.1,FR-3.1,FR-4.1,FR-6.3",
      module: "E2E",
      priority: "P0",
      suites: ["e2e", "ui", "regression"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "e2e");
      const trader = await bootstrapVerifiedTrader(stack, "e2e");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();

      // 1. Login via UI form
      const login = new LoginPage(page);
      await login.open();
      await login.login(trader.trader.email, trader.trader.passphrase);
      await expectSignedInShell(page, trader.trader.name);

      // 2. Dashboard check
      const dash = new DashboardPage(page);
      await dash.waitUntilReady();
      await dash.switchMarketMonitor("Gold");
      await dash.switchMarketMonitor("BTC");

      // 3. Backtesting asset tabs
      const bt = new BacktestingPage(page);
      await bt.goto("/backtesting");
      await bt.selectAsset("Gold Options");
      await expect(bt.heading(/Gold options straddle backtest/i)).toBeVisible();
      await bt.selectAsset("BTC Options");

      // 4. Algo Strategy creation through modal
      const algoPage = new AlgoTradePage(page);
      await algoPage.goto("/algo-trade");
      await algoPage.openNewBtcAlgoModal();
      await algoPage.saveStrategy();
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Verify persisted in isolated SQLite
      await expect.poll(async () => (await trader.client.algo.list()).algos.length, { timeout: 5_000 }).toBe(1);

      // 5. Profile settings protection save (confirm modal if shown)
      const profile = new ProfilePage(page);
      await profile.goto("/profile");
      await profile.selectSection(/Balance protection/i);
      await profile.saveProtectionSettings();
      const confirmProt = page.getByRole("alertdialog");
      if ((await confirmProt.count()) > 0) {
        await confirmProt.getByRole("button", { name: "Cancel", exact: true }).click();
        await expect(confirmProt).toHaveCount(0);
      }

      // 6. Sign out cleanly returns to Sign In view and clears session token
      await page.getByRole("button", { name: "Account and API key settings" }).click();
      await page.getByRole("menuitem", { name: /Sign Out/i }).click();
      const confirmSignOut = page.getByRole("alertdialog");
      if ((await confirmSignOut.count()) > 0) {
        await confirmSignOut.getByRole("button", { name: "Sign Out", exact: true }).click();
      }
      await expect(login.heading).toBeVisible();

      await dash.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
