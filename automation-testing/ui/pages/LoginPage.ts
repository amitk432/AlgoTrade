import type { Locator } from "@playwright/test";
import { BasePage } from "./BasePage";

export class LoginPage extends BasePage {
  get heading(): Locator {
    return this.page.getByRole("heading", { name: "Sign in", exact: true });
  }

  get email(): Locator {
    return this.page.getByLabel("Email address", { exact: true });
  }

  get password(): Locator {
    return this.page.getByLabel("Password", { exact: true });
  }

  async submit(): Promise<void> {
    await this.page.getByRole("button", { name: "Sign in to workspace" }).click();
  }

  async loginAsUser(email: string, password: string): Promise<void> {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit();
  }
}
