import { expect, test } from "../../src/fixtures/tradingFixture";
import { VIEWPORTS } from "../../config/browser_config";
import { tagCase } from "../../src/core/testMeta";
import { expectZeroHorizontalOverflow } from "../../src/assertions/tradingAssertions";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { LoginPage } from "../../src/pages/loginPage";

const VIEWPORT_MATRIX = [
  { name: "mobile-360", ...VIEWPORTS.mobileSmall },
  { name: "mobile-375", ...VIEWPORTS.mobile375 },
  { name: "mobile-390", ...VIEWPORTS.mobile },
  { name: "mobile-430", ...VIEWPORTS.mobileLarge },
  { name: "tablet-768", ...VIEWPORTS.tablet },
  { name: "desktop-1024", ...VIEWPORTS.laptop1024 },
  { name: "desktop-1280", ...VIEWPORTS.laptop },
  { name: "desktop-1440", ...VIEWPORTS.desktop1440 },
  { name: "desktop-1920", ...VIEWPORTS.desktop1920 },
];

test.describe("Responsive Layout Matrix (360px through 1920px)", () => {
  test(
    "TC-RESP-001 | Sign-in & authenticated workspace routes have zero horizontal overflow across all 9 viewports",
    tagCase({
      tcId: "TC-RESP-001",
      reqId: "NFR-2",
      module: "Responsive",
      priority: "P1",
      suites: ["responsive", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "resp");
      const trader = await bootstrapVerifiedTrader(stack, "resp");
      const ctx = await stack.openUiContext(browser, VIEWPORTS.desktop1440);
      const page = await ctx.newPage();

      // Check Login view across mobile & desktop first
      const login = new LoginPage(page);
      await login.open();
      for (const vp of [VIEWPORT_MATRIX[0], VIEWPORT_MATRIX[2], VIEWPORT_MATRIX[6], VIEWPORT_MATRIX[8]]) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await expectZeroHorizontalOverflow(page, "/login", vp.name);
      }

      // Sign in and check workspace routes across the entire 9-viewport matrix
      await page.setViewportSize(VIEWPORTS.desktop1440);
      await login.login(trader.trader.email, trader.trader.passphrase);
      await expect(page.locator("#workspace")).toBeVisible();

      for (const vp of VIEWPORT_MATRIX) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        for (const routePath of ["/dashboard", "/backtesting", "/algo-trade", "/risk", "/profile"]) {
          await page.goto(routePath, { waitUntil: "domcontentloaded" });
          await expect(page.locator("#workspace")).toBeVisible();
          await expectZeroHorizontalOverflow(page, routePath, vp.name);
        }
      }

      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
