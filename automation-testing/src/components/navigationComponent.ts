import { expect, type Page } from "@playwright/test";
import { BaseComponent } from "../core/baseComponent";

export type NavDestination =
  | "Terminal"
  | "BTC Backtest"
  | "Gold Backtest"
  | "BTC Algo"
  | "Gold Algo"
  | "Positions"
  | "Portfolio"
  | "History"
  | "Risk Center"
  | "Settings"
  | "Health";

export class NavigationComponent extends BaseComponent {
  constructor(page: Page) {
    super(page, page.locator("header").first(), "Navigation");
  }

  async navigateTo(label: NavDestination): Promise<void> {
    this.log.step(`Navigate via sidebar/top link to ${label}`);
    const link = this.page.locator("nav").getByRole("link", { name: label, exact: true }).first();
    await expect(link).toBeVisible();
    await link.click();
  }

  async openArchiveCoverageModal(): Promise<void> {
    const opener = this.page.getByRole("button", { name: "Inspect archive coverage" });
    await expect(opener).toBeVisible();
    await opener.click();
    await expect(this.page.getByRole("dialog", { name: "Historical Market Archive Coverage" })).toBeVisible();
  }

  async openCommandPalette(): Promise<void> {
    await this.page.getByRole("button", { name: /Quick Jump|Open Command Palette/i }).click();
    await expect(this.page.getByRole("dialog", { name: "Command Palette" })).toBeVisible();
  }
}
