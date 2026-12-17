import type { Locator, Page } from "@playwright/test";
import { BasePage } from "../core/basePage";

export class LoginPage extends BasePage {
  readonly routePattern = /\/(.*)/;

  constructor(page: Page) {
    super(page, "LoginPage");
  }

  get heading(): Locator {
    return this.page.getByRole("heading", { name: "Sign in", exact: true });
  }

  get email(): Locator {
    return this.page.getByLabel("Email address", { exact: true });
  }

  get password(): Locator {
    return this.page.getByLabel("Password", { exact: true });
  }

  async open(): Promise<void> {
    await this.page.goto("/", { waitUntil: "domcontentloaded" });
  }

  async submit(): Promise<void> {
    await this.page.getByRole("button", { name: "Sign in to workspace" }).click();
  }

  async switchToCreateAccount(): Promise<void> {
    await this.page.getByRole("tab", { name: "Create account" }).click();
  }

  async login(email: string, password: string): Promise<void> {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit();
  }
}
