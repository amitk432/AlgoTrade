import { expect, test } from "../../src/fixtures/tradingFixture";
import { expectTableHeaderTheme } from "../../src/assertions/tableHeaders";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { PortfolioPage } from "../../src/pages/portfolioPage";
import { RiskPage } from "../../src/pages/riskPage";
import { ConfirmationModal } from "../../src/components/confirmationModal";

test.describe("Portfolio Ledger, Active Orders, Reduce-Only Gate & Risk Scenarios", () => {
  test(
    "TC-PORT-UI-001 | Populated account displays Portfolio Ledger, Wallets, Active Positions & Risk Shock Scenarios",
    tagCase({
      tcId: "TC-PORT-UI-001",
      reqId: "FR-5.1",
      module: "Portfolio",
      priority: "P0",
      suites: ["portfolio", "ui", "regression"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "port-ui");
      const trader = await bootstrapVerifiedTrader(stack, "port");
      await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      const position = {
        symbol: "C-BTC-75000-041226",
        product_id: 11,
        side: "long",
        contract_type: "call_options",
        size: 2,
        abs_size: 2,
        entry_price: 100,
        mark_price: 120,
        spot_price: 75000,
        unrealized_pnl_usd: 4,
        realized_pnl_usd: 0,
        margin_usd: 10,
        contract_value: 0.001,
        expiry_date: "2026-12-04",
        greeks: { delta: 0.5, gamma: 0.001, theta: -1, vega: 1 },
      };
      const overview = {
        btc_spot_usd: 75000,
        positions: [position],
        net_greeks: position.greeks,
        summary: {
          margin_utilization_pct: 1,
          total_balance_usd: 1000,
          available_balance_usd: 990,
          blocked_margin_usd: 10,
          open_positions_count: 1,
          open_orders_count: 0,
          orders_sampled: 1,
          fills_sampled: 1,
        },
        daily_ledger: [
          { date: "2026-12-03", opening_balance_usd: 990, closing_balance_usd: 1000, trade_count: 1, net_pnl_usd: 10, trades: [] },
        ],
        balances: [{ asset_symbol: "USD", balance_usd: 1000, available_balance: 990 }],
        charts: { equity_curve: [], daily_pnl: [], by_contract_type: [] },
      };

      const bulkCloses: unknown[] = [];
      await page.route("**/api/portfolio/**", async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === "/api/portfolio/overview") return route.fulfill({ json: overview });
        if (pathname === "/api/portfolio/active") return route.fulfill({ json: { positions: [position], open_orders: [], btc_spot_usd: 75000 } });
        if (pathname === "/api/portfolio/positions/close-all") {
          bulkCloses.push(route.request().postDataJSON());
          return route.fulfill({json:{requested:1,submitted:1,failed_symbols:[]}});
        }
        return route.continue();
      });

      const portfolio = new PortfolioPage(page);
      await portfolio.goto("/portfolio");
      await portfolio.openDailyLedgerTab();
      await expectTableHeaderTheme(page);
      await portfolio.openWalletsTab();
      await page.goBack();
      await expect(page.getByRole("button", { name: "Daily ledger", exact: true })).toHaveAttribute("aria-pressed", "true");

      await page.goto("/portfolio/active", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Active Positions (1)" })).toBeVisible();
      const positions = page.locator(".pf-positions-wrap");
      for (const width of [1470, 1280, 960, 390]) {
        await page.setViewportSize({width,height:900});
        await expect(positions).toBeVisible();
        expect(await positions.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
        await expect(page.getByRole("button",{name:"Close",exact:true})).toBeVisible();
      }
      for (const width of [1110, 1280]) {
        await page.setViewportSize({width,height:900});
        await expectTableHeaderTheme(page);
      }
      await page.getByRole("button",{name:"Close all trades",exact:true}).click();
      const closeDialog = page.getByRole("alertdialog");
      await expect(closeDialog).toBeVisible();
      await closeDialog.getByRole("button",{name:"Cancel"}).click();
      expect(bulkCloses).toEqual([]);
      await page.getByRole("button",{name:"Close all trades",exact:true}).click();
      await closeDialog.getByRole("button",{name:"Close all trades",exact:true}).click();
      await expect(page.getByText("Close orders submitted for 1 position(s). Awaiting Delta fill confirmation.")).toBeVisible();
      expect(bulkCloses).toEqual([{positions:[{product_id:11,size:2}]}]);

      await portfolio.openOrderTicketTab();
      await expect(page.getByRole("button", { name: /Submit (Balanced Straddle|Live Order)/ })).toBeDisabled();

      const risk = new RiskPage(page);
      await risk.goto("/risk");
      await expect(page.getByRole("heading", { name: "Exposure by Expiry" })).toBeVisible();
      await risk.openStressScenariosTab();

      await portfolio.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );

  test(
    "TC-ORDER-UI-001 | Close Only gates non-reduce orders & unconfirmed HTTP failure requires reconciliation",
    tagCase({
      tcId: "TC-ORDER-UI-001",
      reqId: "FR-5.3",
      module: "Portfolio",
      priority: "P0",
      suites: ["portfolio", "trading_safety", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "order-ui");
      const trader = await bootstrapVerifiedTrader(stack, "order");
      await trader.client.profile.setTradingMode("close_only");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      await page.route("**/api/auth/session", async (route) => {
        await route.fulfill({
          json: {
            role: "user",
            is_operator: false,
            execution: "close_only",
            user: { name: trader.trader.name, delta_configured: true, trading_mode: "close_only" },
          },
        });
      });
      await page.route("**/api/portfolio/active", async (route) => {
        await route.fulfill({ json: { positions: [], open_orders: [], btc_spot_usd: 50750, xaut_spot_usd: 3760 } });
      });

      const reduceOnlySent: boolean[] = [];
      await page.route("**/api/portfolio/orders", async (route) => {
        reduceOnlySent.push(Boolean(route.request().postDataJSON()?.reduce_only));
        await route.abort();
      });

      await page.goto("/portfolio/active", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Order ticket", exact: true }).click();
      const submit = page.getByRole("button", { name: /Submit (Balanced Straddle|Live Order)/ });
      await expect(submit).toBeDisabled();

      await page.getByLabel("Reduce-only").check();
      await page.getByLabel("Or Product ID").fill("1");
      await page.getByLabel("Limit Price (USD)").fill("1");

      const confirm = new ConfirmationModal(page, "Submit Live Order to Delta Exchange");
      await submit.click();
      await confirm.cancel();
      expect(reduceOnlySent).toEqual([]);

      await submit.click();
      await confirm.confirm("Submit SELL Order");
      await expect(page.getByText(/Order outcome unconfirmed/)).toBeVisible();
      await expect(submit).toBeDisabled();
      expect(reduceOnlySent).toEqual([true]);

      await trader.client.raw.dispose();
      await ctx.close();
    },
  );

  test("Trade history combines straddles and strangles and explains API exits", async ({ createIsolatedStack, browser }) => {
    const stack = await createIsolatedStack({ withWeb: true }, "hist-ui");
    const trader = await bootstrapVerifiedTrader(stack, "hist");
    const ctx = await stack.openUiContext(browser, { width: 1440, height: 900 });
    const page = await ctx.newPage();
    await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);
    await page.route("**/api/auth/session", (route) => route.fulfill({ json: {
      role: "user", is_operator: false, execution: "close_only",
      user: { name: trader.trader.name, delta_configured: true, trading_mode: "close_only" },
    } }));
    const order = (id: number, symbol: string, side: string, time: string, source: string, size: number, gross: number, fees: number) => ({
      id, symbol, side, source, size, state: "closed", filled: true, order_type: "market_order", stop_order_type: null, stop_price: null,
      limit_price: null, average_fill_price: 10, cashflow_usd: -1, gross_pnl_usd: gross, fees_usd: fees, net_pnl_usd: gross - fees,
      created_at: `2026-12-25T${time}+05:30`,
    });
    const tp = "BTC-50200-251226: P&L $24.30 hit default 50% TP ($+24.30 on $48.60 entry).";
    await page.route("**/api/portfolio/history*", (route) => route.fulfill({ json: {
      inr_per_usd: 85, summary: { fills_count: 0, orders_count: 7, realized_pnl_usd: 1, total_fees_usd: 1, net_pnl_usd: 0, wins: 1, losses: 1 },
      fills: [], exit_reasons: { 1: tp, 2: tp },
      orders: [
        order(1, "P-BTC-50200-251226", "buy", "17:01:52", "api", 300, 17.7, 0.16),
        order(2, "C-BTC-50200-251226", "buy", "17:01:52", "api", 300, 6.6, 0.84),
        order(3, "P-BTC-50200-251226", "sell", "16:47:12", "mobile_app_ios", 300, 0, 0.89),
        order(4, "C-BTC-50200-251226", "sell", "16:47:12", "mobile_app_ios", 300, 0, 1.12),
        order(5, "C-BTC-51000-251226", "buy", "15:00:00", "api", 430, 4, 1),
        order(6, "P-BTC-49000-251226", "buy", "15:00:02", "api", 370, -2, 1),
        order(7, "BTCUSD", "buy", "14:00:00", "mobile_app", 5, 3, 1),
      ],
    } }));
    await page.goto("/portfolio/history", { waitUntil: "domcontentloaded" });
    const rows = page.locator("table.pf-trades tbody tr");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Straddle · 2 legs");
    await expect(rows.nth(0)).toContainText("+$24.30");
    await expect(rows.nth(0)).toContainText("+$23.30");
    await expect(rows.nth(1).locator('[data-label^="Exit reason"]')).toHaveText("—");
    await expect(rows.nth(2)).toContainText("Strangle · 2 legs");
    await expect(rows.nth(2)).toContainText("430 / 370");
    await expect(rows.nth(2)).toContainText("Closed by API");
    await expect(rows.nth(3)).toContainText("Manual close");
    await rows.nth(0).getByText("TP hit (default 50%)").hover();
    await expect(page.getByRole("tooltip")).toContainText("hit default 50% TP");
    await page.getByRole("button", { name: "Show legs of BTC-50200-251226" }).first().click();
    await expect(rows).toHaveCount(6);
    await expect(rows.nth(1)).toContainText("C-BTC-50200-251226");
    await expectTableHeaderTheme(page);
    const table = page.locator("table.pf-trades");
    const cutOff = () => table.evaluate((t) => t.scrollWidth - t.parentElement!.clientWidth);
    expect(await cutOff()).toBeLessThanOrEqual(1); // Net P&L, the last column, is fully on screen
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(rows.first().locator("strong").first()).toBeVisible();
    expect(await rows.locator("strong").evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBeTruthy();
    await trader.client.raw.dispose();
    await ctx.close();
  });
});
