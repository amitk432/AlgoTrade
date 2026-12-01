import { expect, test } from "@playwright/test";
import { BasePage } from "../../pages/BasePage";

test.describe("@smoke UI Smoke Suite", () => {
  test("UI-SMOKE-001: Application loads without uncaught page errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const bp = new BasePage(page);
    await bp.goto("/");
    await expect(page.locator("body")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("UI-SMOKE-002: Theme toggle updates document theme attribute", async ({ page }) => {
    await page.goto("/");
    const before = await page.evaluate(() => document.documentElement.dataset.theme);
    const themeBtn = page.getByRole("button", { name: /Color theme:/ });
    if (await themeBtn.isVisible()) {
      await themeBtn.click();
      const after = await page.evaluate(() => document.documentElement.dataset.theme);
      expect(after).not.toBe(before);
    }
  });
});
