import { expect, type Page } from "@playwright/test";
import { BasePage } from "../core/basePage";
import { NavigationComponent } from "../components/navigationComponent";
import { ThemeControlComponent } from "../components/themeControlComponent";

export class DashboardPage extends BasePage {
  readonly routePattern = /\/($|dashboard)/;
  public readonly nav: NavigationComponent;
  public readonly theme: ThemeControlComponent;

  constructor(page: Page) {
    super(page, "DashboardPage");
    this.nav = new NavigationComponent(page);
    this.theme = new ThemeControlComponent(page);
  }

  async switchMarketMonitor(asset: "BTC" | "Gold"): Promise<void> {
    const group = this.page.getByRole("group", { name: "Market" });
    await group.getByRole("button", { name: asset, exact: true }).click();
    if (asset === "Gold") {
      await expect(this.page.getByRole("heading", { name: /Gold monitor/i })).toBeVisible();
    } else {
      await expect(this.page.getByRole("heading", { name: /BTC sideways/i })).toBeVisible();
    }
  }
}
