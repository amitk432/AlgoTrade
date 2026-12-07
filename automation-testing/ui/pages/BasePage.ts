import { expect, type Page } from "@playwright/test";

export class BasePage {
  constructor(protected readonly page: Page) {}

  async goto(path: string) {
    await this.page.goto(path, { waitUntil: "domcontentloaded" });
  }

  async assertNoHorizontalOverflow() {
    const { sw, iw } = await this.page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }));
    expect(sw).toBeLessThanOrEqual(iw);
  }
}

export class ShellPage extends BasePage {
  async openCommandPalette() {
    await this.page.getByRole("button", { name: "Open Command Palette" }).click();
    await expect(this.page.getByRole("dialog", { name: "Command Palette" })).toBeVisible();
  }

  async toggleSidebar() {
    const btn = this.page.getByRole("button", { name: /Collapse sidebar|Expand sidebar/ });
    await btn.click();
  }

  async selectTheme(mode: "Light" | "Dark" | "System") {
    await this.page.getByRole("radiogroup", { name: "Theme mode" }).getByRole("radio", { name: `${mode} theme` }).click();
  }
}

export class AlgoTradePage extends BasePage {
  async openCreateModal() {
    await this.goto("/algo-trade");
    await this.page.getByRole("button", { name: /Create BTC Algo/i }).first().click();
    await expect(this.page.getByRole("dialog")).toBeVisible();
  }
}
