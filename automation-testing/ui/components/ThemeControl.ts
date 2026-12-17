import type { Page } from "@playwright/test";

export class ThemeControl {
  constructor(private readonly page: Page) {}

  async switchToNext(mode: "Light" | "Dark" | "System"): Promise<void> {
    await this.page.getByRole("button", { name: new RegExp(`Click to switch to ${mode}`, "i") }).click();
  }
}
