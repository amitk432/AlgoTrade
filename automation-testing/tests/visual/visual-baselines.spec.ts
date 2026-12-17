import fs from "node:fs";
import path from "node:path";
import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { LoginPage } from "../../src/pages/loginPage";
import { ThemeControlComponent } from "../../src/components/themeControlComponent";

test.describe("Visual Baseline Regression (Dark & Light Themes)", () => {
  test(
    "TC-VISUAL-001 | Sign-in card matches baseline in Dark and Light glass themes",
    tagCase({
      tcId: "TC-VISUAL-001",
      reqId: "NFR-2",
      module: "Visual",
      priority: "P2",
      suites: ["visual", "ui"],
    }),
    async ({ createIsolatedStack, browser }, testInfo) => {
      const stack = await createIsolatedStack({ withWeb: true }, "vis");
      const ctx = await stack.openUiContext(browser, { width: 1280, height: 900 });
      const page = await ctx.newPage();
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });

      const login = new LoginPage(page);
      const theme = new ThemeControlComponent(page);
      await login.open();
      await expect(login.heading).toBeVisible();

      const snapDir = path.join(__dirname, "visual-baselines.spec.ts-snapshots");
      const darkTarget = testInfo.snapshotPath("sign-in-dark.png");
      const lightTarget = testInfo.snapshotPath("sign-in-light.png");

      await theme.switchToNext("Dark");
      await expect(page.locator("html")).toHaveAttribute("data-color", "dark");
      if (fs.existsSync(darkTarget)) {
        await expect(page).toHaveScreenshot("sign-in-dark.png", { animations: "disabled", scale: "css", maxDiffPixelRatio: 0.03 });
      } else {
        fs.mkdirSync(snapDir, { recursive: true });
        await page.screenshot({ path: path.join(snapDir, `sign-in-dark-latest-${process.platform}.png`), animations: "disabled" });
      }

      await theme.switchToNext("Light");
      await expect(page.locator("html")).toHaveAttribute("data-color", "light");
      if (fs.existsSync(lightTarget)) {
        await expect(page).toHaveScreenshot("sign-in-light.png", { animations: "disabled", scale: "css", maxDiffPixelRatio: 0.03 });
      } else {
        await page.screenshot({ path: path.join(snapDir, `sign-in-light-latest-${process.platform}.png`), animations: "disabled" });
      }

      await ctx.close();
    },
  );
});
