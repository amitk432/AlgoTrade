import { expect, type Page } from "@playwright/test";

export async function expectSignedInShell(page: Page, expectedName?: string): Promise<void> {
  await expect(page.locator("#workspace")).toBeVisible();
  if (expectedName) {
    await expect(page.getByRole("button", { name: "Account and API key settings" })).toContainText(expectedName);
  }
}

export async function expectZeroHorizontalOverflow(page: Page, routeLabel: string, viewportLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    innerW: window.innerWidth,
  }));
  expect(
    metrics.scrollW,
    `Horizontal overflow on ${routeLabel} (${viewportLabel}): scrollWidth=${metrics.scrollW} > innerWidth=${metrics.innerW}`,
  ).toBeLessThanOrEqual(metrics.innerW + 2);
}

export function expectCloseFinancial(actual: number, expected: number, tolerance = 1e-4, context = ""): void {
  expect(
    Math.abs(actual - expected),
    `${context ? `${context}: ` : ""}expected ${expected}, got ${actual}`,
  ).toBeLessThanOrEqual(tolerance);
}
