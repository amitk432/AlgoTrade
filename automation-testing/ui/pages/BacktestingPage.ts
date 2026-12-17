import { BasePage } from "./BasePage";
import type { Locator } from "@playwright/test";

export class BacktestingPage extends BasePage {
  async selectAsset(asset: "BTC Options" | "Gold Options" | "Gold Futures"): Promise<void> {
    await this.page.getByRole("tab", { name: asset, exact: true }).click();
  }

  heading(name: RegExp): Locator {
    return this.page.getByRole("heading", { name });
  }
}
