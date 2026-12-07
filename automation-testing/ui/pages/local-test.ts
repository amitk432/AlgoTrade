import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";
export const test = base.extend({
  page: async ({ page, baseURL }, use) => {
    if (process.env.UI_LOCAL_FIXTURES === "1") {
      const origin = new URL(baseURL!).origin;
      if (!["localhost","127.0.0.1"].includes(new URL(origin).hostname)) throw new Error("Local fixtures require a loopback preview");
      await page.context().route("**/*", route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin || request.method() !== "GET") return route.abort();
        if (url.pathname === "/api/auth/providers") return route.fulfill({json:{enabled:false}});
        if (url.pathname.startsWith("/api/") || url.pathname === "/health") return route.fulfill({status:503,json:{detail:"Isolated preview"}});
        return route.continue();
      });
    }
    await use(page);
  },
});
