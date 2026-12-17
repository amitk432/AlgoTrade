import { expect, type Locator, type Page } from "@playwright/test";
import { BaseComponent } from "../core/baseComponent";

export class BacktestReplayModal extends BaseComponent {
  constructor(page: Page) {
    super(page, page.getByRole("dialog", { name: /^Trade Process/ }), "BacktestReplayModal");
  }

  get dialog(): Locator {
    return this.root;
  }

  async expectOpen(): Promise<void> {
    await expect(this.root).toBeVisible();
  }

  async expectClosed(): Promise<void> {
    await expect(this.root).toHaveCount(0);
  }

  async closeWithEscape(): Promise<void> {
    await this.page.keyboard.press("Escape");
    await this.expectClosed();
  }
}
