import { expect, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";

export class ProfilePage extends BasePage {
  readonly routePattern = /\/profile/;

  constructor(page: Page) {
    super(page, "ProfilePage");
  }

  async selectSection(sectionLabel: string | RegExp): Promise<void> {
    const nav = this.page.getByRole("navigation", { name: "Profile settings sections" });
    await nav.getByRole("link", { name: sectionLabel }).click();
  }

  async saveProtectionSettings(): Promise<void> {
    const btn = this.page.getByRole("button", { name: /Save protection/i });
    await expect(btn).toBeVisible();
    await btn.click();
  }
}
