import { test as base } from "@playwright/test";

export { expect } from "@playwright/test";

export const test = base.extend({
  context: async ({ context, baseURL }, use) => {
    if (!baseURL) throw new Error("QA preview URL is required");
    const origin = new URL(baseURL).origin;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin || request.method() !== "GET") {
        await route.abort();
      } else if (url.pathname === "/api/auth/providers") {
        await route.fulfill({ json: { enabled: false } });
      } else if (url.pathname.startsWith("/api/") || url.pathname === "/health") {
        await route.fulfill({ status: 503, json: { detail: "Isolated QA preview" } });
      } else {
        await route.continue();
      }
    });
    await context.routeWebSocket("**/*", (socket) => socket.close());
    await use(context);
  },
});
