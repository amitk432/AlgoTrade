import { expect, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";

export class RiskPage extends BasePage {
  readonly routePattern = /\/risk/;

  constructor(page: Page) {
    super(page, "RiskPage");
  }

  async openStressScenariosTab(): Promise<void> {
    await this.page.getByRole("button", { name: "Stress scenarios" }).click();
    await expect(this.page.getByRole("heading", { name: "BTC Spot Shock Scenarios" })).toBeVisible();
  }
}
