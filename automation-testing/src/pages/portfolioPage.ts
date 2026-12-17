import { expect, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";

export class PortfolioPage extends BasePage {
  readonly routePattern = /\/portfolio/;

  constructor(page: Page) {
    super(page, "PortfolioPage");
  }

  async openDailyLedgerTab(): Promise<void> {
    await this.page.getByRole("button", { name: "Daily ledger", exact: true }).click();
    await expect(this.page.getByRole("heading", { name: /Day-Wise Account Balance/ })).toBeVisible();
  }

  async openWalletsTab(): Promise<void> {
    await this.page.getByRole("button", { name: "Wallets & contracts" }).click();
    await expect(this.page.getByRole("heading", { name: /Wallet Balances/ })).toBeVisible();
  }

  async openOrderTicketTab(): Promise<void> {
    await this.page.getByRole("button", { name: "Order ticket", exact: true }).click();
  }
}
