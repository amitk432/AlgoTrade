import { expect, test } from "../../fixtures/test";
import { LoginPage } from "../../pages/LoginPage";
import { ThemeControl } from "../../components/ThemeControl";

test("TC-VISUAL-001 | Sign-in appearance in dark and light themes", {
  tag: ["@visual", "@P2"],
  annotation: { type: "requirement", description: "NFR-2" },
}, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const login = new LoginPage(page);
  const theme = new ThemeControl(page);
  await login.goto("/");
  await expect(login.heading).toBeVisible();
  await theme.switchToNext("Dark");
  await expect(page.locator("html")).toHaveAttribute("data-color", "dark");
  await expect(page).toHaveScreenshot("sign-in-dark.png", { animations: "disabled", scale: "css" });
  await theme.switchToNext("Light");
  await expect(page.locator("html")).toHaveAttribute("data-color", "light");
  await expect(page).toHaveScreenshot("sign-in-light.png", { animations: "disabled", scale: "css" });
});
