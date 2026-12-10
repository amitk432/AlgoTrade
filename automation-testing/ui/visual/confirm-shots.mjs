// Screenshots of confirmation pop-ups (never clicks a final Confirm). All /api traffic mocked; writes are refused.
//   node visual/confirm-shots.mjs <label>
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "../../../docs/ui-ux/screenshots", process.argv[2] || "confirm");
fs.mkdirSync(out, { recursive: true });
const BASE = process.env.UI_BASE || "http://localhost:4173";
const profile = { id: 1, name: "Demo Trader", email: "demo@example.invalid", email_verified: true, google_linked: false,
  avatar_url: null, timezone: "Asia/Kolkata", preferred_currency: "USD", default_lot_size: 100, delta_configured: true,
  delta_key_hint: "TEST••••KEY", trading_mode: "close_only", operator_configured: true, operator_valid: true, role: "user" };
const FIX = { "/api/auth/session": { role: "user", is_operator: false, execution: "paper", user: profile }, "/api/profile": profile,
  "/api/dashboard/ticker": { btc_spot_usd: 50280.0, xaut_spot_usd: null, at: new Date().toISOString() } };
const violations = [];
const SCENES = [
  ["estop-pause", "/dashboard", async (p) => { await p.getByRole("button", { name: /^Stop$/ }).click(); }],
  ["estop-closeall", "/dashboard", async (p) => {
    await p.getByRole("button", { name: /^Stop$/ }).click();
    await p.getByText("…and close every open position now").click();
    await p.getByRole("alertdialog").locator("input[type=text], input:not([type])").fill("CLOSE");
  }],
  ["operator-token", "/profile?section=security", async (p) => {
    const tab = p.getByRole("button", { name: /Security & Operator/ });
    if (await tab.count()) await tab.first().click();
    await p.locator('input[type="password"][placeholder*="token" i], input[placeholder*="API_TOKEN"]').first().fill("demo-token");
    await p.getByRole("button", { name: /Update Operator Token|Add Operator Token/ }).click();
  }],
  ["sign-out", "/dashboard", async (p) => {
    await p.getByRole("button", { name: /Account and API key settings/ }).click();
    await p.getByRole("menuitem", { name: /Sign Out/ }).click();
  }],
];
const browser = await chromium.launch();
for (const [vp, w, h] of [["1440", 1440, 900], ["390", 390, 844]]) {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: vp === "390" ? 2 : 1, colorScheme: theme });
    await ctx.addInitScript((t) => { localStorage.setItem("auth_token", "mock-token"); localStorage.setItem("delta-theme", t); }, theme);
    await ctx.route("**/api/**", (r) => {
      const q = r.request(), pth = new URL(q.url()).pathname;
      if (q.method() !== "GET") { violations.push(`${q.method()} ${pth}`); return r.fulfill({ status: 405, json: { detail: "blocked" } }); }
      return pth in FIX ? r.fulfill({ json: FIX[pth] }) : r.fulfill({ status: 503, json: { detail: "mocked" } });
    });
    const page = await ctx.newPage();
    for (const [name, route, act] of SCENES) {
      try {
        await page.goto(BASE + route, { waitUntil: "networkidle" });
        await act(page);
        await page.waitForSelector(".confirm-dialog", { timeout: 4000 });
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(out, `${vp}-${theme}-${name}.png`) });
        console.log("ok", vp, theme, name);
      } catch (e) { console.log("FAIL", vp, theme, name, e.message.split("\n")[0]); }
    }
    await ctx.close();
  }
}
await browser.close();
console.log("blocked writes:", violations.length ? violations.join(", ") : "none");
