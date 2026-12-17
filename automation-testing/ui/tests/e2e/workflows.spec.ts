import { expect, test } from "../../fixtures/test";
import { LoginPage } from "../../pages/LoginPage";

test("TC-AUTH-UI-001 | Protected route requires a valid sign-in form", {
  tag: ["@e2e", "@negative", "@sanity", "@P1"],
  annotation: { type: "requirement", description: "FR-1.1" },
}, async ({ page }) => {
  const login = new LoginPage(page);
  await login.goto("/portfolio/active");
  await expect(login.heading).toBeVisible();
  await login.submit();
  await expect(login.email).toBeFocused();
  expect(await login.email.evaluate((input: HTMLInputElement) => input.validity.valueMissing)).toBe(true);
  await expect(login.heading).toBeVisible();
});
