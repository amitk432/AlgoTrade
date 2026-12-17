import { expect, type Locator, type Page } from "@playwright/test";
import { BaseComponent } from "../core/baseComponent";

export type ThemeMode = "Light" | "Dark" | "System";

export class ThemeControlComponent extends BaseComponent {
  constructor(page: Page) {
    super(page, page.getByRole("button", { name: /^Theme:/ }).first(), "ThemeControl");
  }

  get trigger(): Locator {
    return this.root;
  }

  async switchToNext(mode: ThemeMode): Promise<void> {
    await this.page.getByRole("button", { name: new RegExp(`Click to switch to ${mode}`, "i") }).click();
    await expect(this.page.locator("html")).toHaveAttribute("data-theme", mode.toLowerCase());
  }
}
