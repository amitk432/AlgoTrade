import { expect, type Locator, type Page } from "@playwright/test";
import { BaseComponent } from "../core/baseComponent";

export class ConfirmationModal extends BaseComponent {
  constructor(page: Page, dialogName?: string | RegExp) {
    const loc = dialogName
      ? page.getByRole("alertdialog", { name: dialogName })
      : page.getByRole("alertdialog").first();
    super(page, loc, "ConfirmationModal");
  }

  get dialog(): Locator {
    return this.root;
  }

  async cancel(): Promise<void> {
    await this.root.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(this.root).toHaveCount(0);
  }

  async confirm(buttonLabel: string | RegExp): Promise<void> {
    await this.root.getByRole("button", { name: buttonLabel }).click();
  }
}
