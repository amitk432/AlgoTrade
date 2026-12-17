import { expect, type Locator, type Page } from "@playwright/test";
import { TestLogger } from "./testLogger";

export abstract class BasePage {
  protected readonly log: TestLogger;
  public readonly consoleErrors: string[] = [];
  public readonly pageErrors: string[] = [];

  constructor(
    public readonly page: Page,
    name: string,
  ) {
    this.log = new TestLogger(name);
    page.on("console", (msg) => {
      if (msg.type() === "error") this.consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      this.pageErrors.push(err.message);
    });
  }

  abstract readonly routePattern: RegExp;

  async goto(routePath = "/"): Promise<void> {
    this.log.step(`Navigating to ${routePath}`);
    await this.page.goto(routePath, { waitUntil: "domcontentloaded" });
    await this.waitUntilReady();
  }

  async waitUntilReady(): Promise<void> {
    await expect(this.page).toHaveURL(this.routePattern);
    const workspace = this.page.locator("#workspace, main").first();
    await expect(workspace).toBeVisible();
  }

  byTestId(id: string): Locator {
    return this.page.getByTestId(id);
  }

  async clickAndWait(locator: Locator): Promise<void> {
    await expect(locator).toBeVisible();
    await expect(locator).toBeEnabled();
    await locator.click();
  }

  async assertNoHorizontalOverflow(tolerancePx = 2): Promise<void> {
    const metrics = await this.page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      innerWidth: window.innerWidth,
    }));
    expect(
      metrics.scrollWidth,
      `Horizontal overflow detected: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
    ).toBeLessThanOrEqual(metrics.innerWidth + tolerancePx);
  }

  async expectNoRuntimeErrors(): Promise<void> {
    expect(this.pageErrors, `Uncaught page errors: ${this.pageErrors.join("; ")}`).toEqual([]);
  }
}
