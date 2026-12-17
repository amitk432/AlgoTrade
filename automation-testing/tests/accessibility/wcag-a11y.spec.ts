import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "../../src/fixtures/tradingFixture";
import { recordOutcome, tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { LoginPage } from "../../src/pages/loginPage";

test.describe("Accessibility Audits (WCAG 2.2 AA Automated Axe-core Checks)", () => {
  test(
    "TC-A11Y-001 | Zero critical Axe-core WCAG violations across Sign In and core authenticated routes",
    tagCase({
      tcId: "TC-A11Y-001",
      reqId: "NFR-2",
      module: "Accessibility",
      priority: "P1",
      suites: ["accessibility", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "a11y");
      const trader = await bootstrapVerifiedTrader(stack, "a11y");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();

      // Audit Sign-In page before login
      const login = new LoginPage(page);
      await login.open();
      await expect(login.heading).toBeVisible();
      const loginScan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const loginCritical = loginScan.violations.filter((v) => v.impact === "critical");
      expect(loginCritical, JSON.stringify(loginCritical)).toEqual([]);

      // Sign in cleanly and audit core routes
      await login.login(trader.trader.email, trader.trader.passphrase);
      await expect(page.locator("#workspace")).toBeVisible();

      const routes = ["/dashboard", "/backtesting", "/algo-trade", "/portfolio", "/risk", "/profile", "/system-health"];
      let nonCriticalCount = 0;

      for (const routePath of routes) {
        await page.goto(routePath, { waitUntil: "domcontentloaded" });
        await expect(page.locator("#workspace")).toBeVisible();
        const result = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        const critical = result.violations.filter((v) => v.impact === "critical");
        nonCriticalCount += result.violations.length - critical.length;
        expect(critical, `Critical WCAG violation on ${routePath}: ${JSON.stringify(critical)}`).toEqual([]);
      }

      recordOutcome("TC-A11Y-001", `Scanned ${routes.length + 1} routes: 0 critical violations (${nonCriticalCount} non-critical)`);
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
