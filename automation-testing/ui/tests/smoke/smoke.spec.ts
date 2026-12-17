import { expect, test } from "../../pages/local-test";
import { LoginPage } from "../../pages/LoginPage";
import { ThemeControl } from "../../components/ThemeControl";

test.describe("@smoke UI Smoke Suite", () => {
  test("UI-SMOKE-001: Application loads without uncaught page errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const bp = new LoginPage(page);
    await bp.goto("/");
    await expect(bp.heading).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("UI-SMOKE-002: Unified Light/Dark/System theme selector updates document attributes", async ({ page }) => {
    await page.goto("/");
    const theme = new ThemeControl(page);
    await theme.switchToNext("Dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveAttribute("data-color", "dark");
    await theme.switchToNext("Light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).toHaveAttribute("data-color", "light");
    await theme.switchToNext("System");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
  });
});
