import { expect, type Locator, type Page } from "@playwright/test";
import { TestLogger } from "./testLogger";

export abstract class BaseComponent {
  protected readonly log: TestLogger;

  constructor(
    protected readonly page: Page,
    protected readonly root: Locator,
    name: string,
  ) {
    this.log = new TestLogger(name);
  }

  async expectVisible(): Promise<void> {
    await expect(this.root).toBeVisible();
  }

  async expectHidden(): Promise<void> {
    await expect(this.root).toBeHidden();
  }
}
