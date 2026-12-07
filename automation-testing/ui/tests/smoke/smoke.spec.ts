import { expect, test } from "../../pages/local-test";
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

  test("UI-SMOKE-002: Unified Light/Dark/System theme selector updates document attributes", async ({ page }) => {
    await page.goto("/");
    const group = page.getByRole("radiogroup", { name: "Theme mode" });
    await expect(group).toHaveCount(1);
    await group.getByRole("radio", { name: "Light theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).toHaveAttribute("data-color", "light");
    await group.getByRole("radio", { name: "System theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "system");
    await group.getByRole("radio", { name: "Dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveAttribute("data-color", "dark");
  });
});
