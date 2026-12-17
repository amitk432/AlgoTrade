import { expect, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";

export class HealthPage extends BasePage {
  readonly routePattern = /\/system-health/;

  constructor(page: Page) {
    super(page, "HealthPage");
  }

  async switchTab(tabLabel: "Connections" | "Market archive" | "Worker schedules"): Promise<void> {
    await this.page.getByRole("tab", { name: tabLabel, exact: true }).click();
    await expect(this.page.getByRole("tab", { name: tabLabel, exact: true })).toHaveAttribute("aria-selected", "true");
  }
}
