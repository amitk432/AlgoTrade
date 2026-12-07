// Visual + layout audit of the built frontend with ALL API traffic mocked.
//   cd frontend && npm run build && npx vite preview --port 4173 --strictPort &
//   cd automation-testing/ui && node visual/shots.mjs <label> [routes=all] [viewports=all] [themes=dark,light]
// Writes docs/ui-ux/screenshots/<label>/<viewport>-<theme>-<route>.png and <label>/report.json.
// Network guard: every /api request is answered here. GETs get fixtures or a 503; any non-GET is refused and
// recorded as a violation, so no request can reach a backend or the exchange.
import AxeBuilder from "@axe-core/playwright";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const [label = "run", routeArg = "all", vpArg = "all", themeArg = "dark,light"] = process.argv.slice(2);
const audit = process.env.UI_AUDIT === "1";
const BASE = process.env.UI_BASE || "http://localhost:4173";

if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(BASE).hostname)) throw new Error("Local preview required");

const ROUTES = ["/dashboard", "/backtesting", "/gold/backtest", "/algo-trade", "/algo-trade?asset=gold", "/portfolio",
  "/portfolio/active", "/portfolio/history", "/risk", "/system-health", "/profile"];
const VIEWPORTS = { "360": [360,800], "375": [375,812], "430": [430,932], "1280": [1280,800], "1920": [1920,1080], "1440": [1440, 900], "1024": [1024, 768], "768": [768, 1024], "390": [390, 844] };

const gold = JSON.parse(fs.readFileSync(path.join(here, "fixtures/gold.json"), "utf8"));
const profile = {
  id: 1, name: "Demo Trader", email: "demo@example.invalid", email_verified: true, google_linked: false,
  avatar_url: null, phone: null, timezone: "Asia/Kolkata", preferred_currency: "USD", default_lot_size: 100,
  default_capital_usd: "100", default_stop_loss_usd: "0", default_take_profit_usd: "0", delta_configured: false,
  delta_key_hint: null, trading_mode: "close_only", operator_configured: false, operator_valid: false, role: "user",
};
const FIXTURES = {
  "/api/auth/session": { role: "user", is_operator: false, execution: "paper", user: profile },
  "/api/profile": profile,
  "/api/dashboard/summary": {
    profile, delta_active: false, delta_error: "No Delta key saved (mock fixture)",
    account_snapshot: { total_balance_usd: null, available_balance_usd: null, blocked_margin_usd: null,
      unrealized_pnl_usd: 0, open_positions_count: 0, xaut_spot_usd: null },
    active_positions: [],
    sideways_market: { btc_spot_usd: null, recent_move_pct: 0, is_sideways: false, atm_strike: null,
      atm_straddle_mark_usd: null, samples: 0 },
    trade_stats: { total_saved_trades: 0, sampled_trades: 0, wins: 0, losses: 0, win_rate_pct: null,
      gross_pnl_usd: 0, fees_usd: 0, net_pnl_usd: 0, recent_trades: [] },
    algo_summary: { total_algos: 0, active_algos: 0, trailing_sl_active: false, active_list: [] },
    backtests_count: 0,
  },
  "/api/backtests/saved": [], "/api/gold/algos": [],
  "/api/dashboard/ticker": { btc_spot_usd: 50280.0, xaut_spot_usd: null, at: new Date().toISOString() },
  ...gold,
};

const shotsDir = path.join(root, "docs/ui-ux/screenshots", label);
fs.mkdirSync(shotsDir, { recursive: true });
const report = { label, base: BASE, at: new Date().toISOString(), results: [], violations: [] };
const browser = await chromium.launch();
const routes = routeArg === "all" ? ROUTES : routeArg.split(",");
const vps = vpArg === "all" ? ["390", "768", "1024", "1440"] : vpArg.split(",");
async function captureViewport(vp) {
  for (const theme of themeArg.split(",")) {
    const [width, height] = VIEWPORTS[vp];
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: vp === "390" ? 2 : 1,
      timezoneId: "Asia/Kolkata", colorScheme: theme === "light" ? "light" : "dark" });
    await ctx.addInitScript((t) => {
      window.__localMetrics = { largestContentfulPaintMs: null, layoutShiftSum: 0 };
      if (PerformanceObserver.supportedEntryTypes.includes("largest-contentful-paint"))
        new PerformanceObserver(list => {
          const last = list.getEntries().at(-1);
          if (last) window.__localMetrics.largestContentfulPaintMs = Math.round(last.startTime);
        }).observe({type:"largest-contentful-paint", buffered:true});
      if (PerformanceObserver.supportedEntryTypes.includes("layout-shift"))
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__localMetrics.layoutShiftSum += entry.value;
        }).observe({type:"layout-shift", buffered:true});
      localStorage.setItem("auth_token", "mock-token");
      localStorage.setItem("delta-theme", t);
    }, theme);
    await ctx.route("**/*", route => new URL(route.request().url()).origin === new URL(BASE).origin
      ? route.continue() : route.abort());
    await ctx.route("**/api/**", (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname;
      if (req.method() !== "GET") {
        report.violations.push(`${req.method()} ${p}`);
        return route.fulfill({ status: 405, json: { detail: "mutation blocked by visual audit" } });
      }
      if (p === "/api/auth/session" && new URL(req.frame().url()).pathname === "/auth") return route.fulfill({status: 401, json: {detail: "Signed out"}});
      if (p in FIXTURES) return route.fulfill({ json: FIXTURES[p] });
      return route.fulfill({ status: 503, json: { detail: "Not available in mocked audit" } });
    });
    await ctx.route("**/health", (r) => r.fulfill({ json: { status: "ok" } }));
    const page = await ctx.newPage();
    for (const r of routes) {
      const errors = [];
      page.removeAllListeners("console"); page.removeAllListeners("pageerror");
      page.on("console", (m) => { if (m.type() === "error" && !/503|Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`));
      await page.goto(BASE + r, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      if (process.env.UI_INTERACTIONS === "1" && r === "/dashboard") {
        if (width <= 1024) {
          const opener = page.getByRole("button", {name:"Open navigation menu"});
          await opener.click();
          await page.getByRole("button", {name:"Close navigation"}).waitFor();
          await page.keyboard.press("Escape");
          await page.getByRole("button", {name:"Close navigation"}).waitFor({state:"hidden"});
          assert.ok(await opener.evaluate(el => el === document.activeElement));
        }
        if (width <= 1024) await page.getByRole("button", {name:"Open navigation menu"}).click();
        await page.getByRole("radio", {name:"System",exact:true}).click();
        await page.waitForFunction(() => document.documentElement.dataset.theme === "system");
        await page.emulateMedia({colorScheme:"light"});
        await page.waitForFunction(() => document.documentElement.dataset.color === "light");
        await page.emulateMedia({colorScheme:"dark"});
        await page.waitForFunction(() => document.documentElement.dataset.color === "dark");
        await page.reload({waitUntil:"networkidle"});
      }
      if (audit && r === "/dashboard") {
        await page.keyboard.press("Control+k");
        const search = page.getByRole("searchbox", { name: "Search workspaces and actions" });
        await search.fill("Gold");
        assert.ok(await page.getByRole("dialog").getByRole("button", { name: /Gold Backtesting/ }).isVisible());
        await page.keyboard.press("Escape");
        await page.getByRole("dialog", {name:"Command palette"}).waitFor({state:"hidden"});
      }
      const accessibility = audit ? (await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa","wcag22aa"]).analyze()).violations.map(v => ({id:v.id, impact:v.impact, targets:v.nodes.map(n => n.target)})) : undefined;
      const layout = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const over = [];
        for (const el of document.querySelectorAll("body *")) {
          const b = el.getBoundingClientRect();
          if (b.width && b.right > vw + 1 && !el.closest(".scroll, .table-scroll, [data-scroll-x]")) {
            const id = el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.split(" ").slice(0, 2).join(".") : "");
            if (!over.includes(id)) over.push(id);
          }
        }
        const unnamed = [...document.querySelectorAll("button, a[href], [role=button]")].filter((b) =>
          !(b.getAttribute("aria-label") || b.textContent.trim() || b.getAttribute("title"))).length;
        const small = [...document.querySelectorAll("button, a[href], input, select")].filter((b) => {
          const r = b.getBoundingClientRect(); return r.width && r.height && (r.height < 24 || r.width < 24);
        }).length;
        const navigation = performance.getEntriesByType("navigation")[0];
        const resources = performance.getEntriesByType("resource");
        return { ...window.__localMetrics, domContentLoadedMs: Math.round(navigation.domContentLoadedEventEnd),
          apiReads: resources.filter(entry => new URL(entry.name).pathname.startsWith("/api/")).length,
          pageOverflow: document.documentElement.scrollWidth - vw, overflowing: over.slice(0, 8), unnamed, small,
          h1: document.querySelectorAll("h1").length };
      });
      const file = `${vp}-${theme}-${r.replace(/^\//, "").replace(/[/?=]/g, "_") || "root"}.png`;
      await page.screenshot({ path: path.join(shotsDir, file), fullPage: vp === "390" || vp === "1440" });
      report.results.push({ route: r, viewport: vp, theme, file, errors, accessibility, ...layout });
    }
    await ctx.close();
  }
}
for (let index = 0; index < vps.length; index += 2) {
  await Promise.all(vps.slice(index, index + 2).map(captureViewport));
}
await browser.close();
fs.writeFileSync(path.join(shotsDir, "report.json"), JSON.stringify(report, null, 1));
const bad = report.results.filter((x) => x.pageOverflow > 0 || x.errors.length);
console.log(`${report.results.length} screens, ${bad.length} with overflow/errors, ${report.violations.length} blocked mutations`);
for (const b of bad) console.log(` ${b.viewport} ${b.theme} ${b.route}: overflow=${b.pageOverflow} ${b.overflowing.join(" ")} ${b.errors.join(" | ")}`);

if (bad.length || report.violations.length || report.results.some(result => result.accessibility?.length)) process.exitCode = 1;
