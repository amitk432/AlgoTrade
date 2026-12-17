import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";
import { BacktestReplayModal } from "../components/backtestReplayModal";

export class BacktestingPage extends BasePage {
  readonly routePattern = /\/(backtesting|gold)/;
  public readonly replayModal: BacktestReplayModal;

  constructor(page: Page) {
    super(page, "BacktestingPage");
    this.replayModal = new BacktestReplayModal(page);
  }

  async selectAsset(asset: "BTC Options" | "Gold Options" | "Gold Futures"): Promise<void> {
    await this.page.getByRole("tab", { name: asset, exact: true }).click();
  }

  heading(name: RegExp): Locator {
    return this.page.getByRole("heading", { name });
  }

  async runBacktest(): Promise<void> {
    const btn = this.page.getByRole("button", { name: "Run backtest" });
    await expect(btn).toBeVisible();
    await btn.click();
  }
}
