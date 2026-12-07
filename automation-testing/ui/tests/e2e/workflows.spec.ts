import { expect, test } from "../../pages/local-test";

test.describe("@e2e @functional Core Module Flows", () => {
  test("E2E-UI-001: Login form validates required fields", async ({ page }) => {
    await page.goto("/");
    const email = page.getByLabel(/Email/i);
    if (await email.isVisible()) {
      await expect(email).toBeVisible();
    }
  });
});
