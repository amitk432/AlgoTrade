import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const html = readFileSync(resolve(__dirname, "../../../deploy/oci/maintenance/index.html"), "utf8");

test("Update page needs nothing from the app, fits a phone and opens the app when it is back", async ({ page }) => {
  let up = false;
  const outside: string[] = [];
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/health") return route.fulfill({ status: up ? 200 : 503, json: {} });
    if (pathname !== "/portfolio") outside.push(pathname);
    return route.fulfill({ contentType: "text/html", body: up ? "<h1>App</h1>" : html });
  });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto("http://update.test/portfolio");
  await expect(page.getByRole("heading", { name: "We're installing an update" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByRole("status")).toContainText("Still updating");
  up = true;
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByRole("heading", { name: "App" })).toBeVisible(); // same address, so the user returns where they were
  expect(outside).toEqual([]);
});
