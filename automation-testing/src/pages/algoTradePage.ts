import { expect, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";

export class AlgoTradePage extends BasePage {
  readonly routePattern = /\/algo-trade/;

  constructor(page: Page) {
    super(page, "AlgoTradePage");
  }

  async openNewBtcAlgoModal(): Promise<void> {
    await this.page.getByRole("button", { name: /New Options Algo|Create BTC Algo|New BTC/i }).first().click();
    await expect(this.page.getByRole("dialog")).toBeVisible();
  }

  async openNewGoldAlgoModal(): Promise<void> {
    await this.page.getByRole("button", { name: /New Gold Options Algo/i }).first().click();
    await expect(this.page.getByRole("dialog")).toBeVisible();
  }

  async saveStrategy(): Promise<void> {
    await this.page.getByRole("button", { name: "Save Algo Strategy" }).click();
  }
}
