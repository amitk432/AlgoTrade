import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "../../pages/local-test";

test.describe("@accessibility WCAG 2.2 AA Checks", () => {
  test("A11Y-001: Entry route has zero critical accessibility violations", async ({ page }) => {
    await page.goto("/");
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const critical = results.violations.filter((v) => v.impact === "critical");
    expect(critical).toEqual([]);
  });
});
