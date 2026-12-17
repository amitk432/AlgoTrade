import { expect, type Page } from "@playwright/test";
import { BaseComponent } from "../core/baseComponent";

export class TradingPermissionModal extends BaseComponent {
  constructor(page: Page) {
    super(page, page.getByRole("dialog").first(), "TradingPermissionModal");
  }

  async openFromHeader(): Promise<void> {
    await this.page.getByRole("button", { name: /LIVE TRADING OFF|READ ONLY|CLOSE ONLY|LIVE TRADING ON/i }).first().click();
  }

  async selectModeAndConfirm(mode: "Read only" | "Close only" | "Live trading on", livePhrase?: string): Promise<void> {
    await this.page.getByRole("radio", { name: new RegExp(mode, "i") }).click();
    if (mode === "Read only") {
      await this.page.getByRole("button", { name: /^Confirm read only$/i }).click();
    } else if (mode === "Close only") {
      await this.page.getByRole("button", { name: /^Confirm close only$/i }).click();
    } else {
      const btn = this.page.getByRole("button", { name: /^Enable live trading$/i });
      if (livePhrase !== undefined) {
        await this.page.getByLabel(/confirm real-money trading/i).fill(livePhrase);
      }
      await expect(btn).toBeEnabled();
      await btn.click();
    }
  }
}
