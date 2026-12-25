import { expect, test } from "../../src/fixtures/tradingFixture";
import { buildSyntheticAlgoStrategy } from "../../src/factories/dataFactory";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";

test("History shows the settings a trade opened with, and pop-ups ignore outside clicks", async ({ browser, createIsolatedStack }) => {
  const stack = await createIsolatedStack({ withWeb: true });
  const trader = await bootstrapVerifiedTrader(stack, "history");
  // The algo now says 90%; the trade was opened at 40%.
  const algo = await trader.client.algo.create(buildSyntheticAlgoStrategy({
    name: "History algo", symbol: "BTC", combined_stop_loss_usd: 90, combined_sl_unit: "percent",
  }));
  const ctx = await stack.openUiContext(browser, { width: 1440, height: 900 });
  const page = await ctx.newPage();
  await page.addInitScript((token) => localStorage.setItem("auth_token", token), trader.accessToken);
  const cycle = (id: number, extra: object) => ({
    id, algo_id: algo.id, algo_name: "History algo", symbol: "BTC", mode: "paper", status: "closed", leverage: 50,
    entry_time_utc: `2026-12-2${id}T11:00:00+00:00`, exit_time_utc: `2026-12-2${id}T11:14:00+00:00`,
    entry_spot_usd: 50400, exit_spot_usd: 50500, starting_capital_usd: 100, ending_capital_usd: 90, capital_return_pct: -10,
    call_symbol: "C-BTC-50400-251226", put_symbol: "P-BTC-50400-251226", lots_per_leg: 300, call_lots: 300, put_lots: 300,
    entry_combined_premium_usd: 200, exit_combined_premium_usd: 300, orders: [], gross_pnl_usd: -30, fees_usd: 4, net_pnl_usd: -34,
    peak_pnl_usd: 0, close_reason: "Manual close", exit_thresholds: null, entry_settings: null, ...extra,
  });
  await page.route(/\/api\/algos$/, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), cycles: [
      cycle(5, { entry_settings: {
        entry_time_ist: "16:30", exit_time_ist: "17:29", combined_stop_loss_usd: 40, combined_sl_unit: "percent",
        combined_take_profit_usd: 50, combined_tp_unit: "percent", trailing_sl_enabled: true, trailing_sl_activate_usd: 60,
        trailing_activate_unit: "percent", trailing_sl_offset_usd: 10, trailing_offset_unit: "percent", disable_tp_on_trailing: true,
        breakeven_enabled: true, move_sl_to_breakeven_usd: 40, breakeven_unit: "percent", breakeven_buffer_usd: 1 } }),
      cycle(4, {}),
      cycle(3, { close_reason: "Combined P&L $4.00 dropped below breakeven SL floor $4.05 (peak $9.00)" }),
    ] } });
  });
  await page.goto("/algo-trade?asset=btc");

  await page.getByRole("button", { name: /configuration|details|info/i }).filter({ visible: true }).first().click();
  const info = page.getByRole("dialog", { name: "History algo" });
  await expect(info).toContainText("−90%");
  await page.mouse.click(5, 450);
  await expect(info).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(info).toHaveCount(0);

  await page.getByRole("button", { name: "BTC execution history" }).click();
  const names = page.locator('.algo-cycle-table td[data-label="Algo"] .has-reason');
  await names.first().hover();
  const tip = page.getByRole("tooltip");
  await expect(tip).toContainText("−40% (−$24.00)"); // 40% of 200 x 300 lots x 0.001
  await expect(tip).toContainText("From 60% of TP, trails 10% of peak, TP off");
  await expect(tip).toContainText("At 40% of TP");
  await expect(tip).not.toContainText("90%");
  await names.nth(1).hover();
  await expect(tip).toContainText("not saved for this trade");
  await names.nth(2).hover();
  await expect(tip).toContainText("On, stop moved to +$4.05"); // agrees with the reason on its status pill
  await expect(tip).toContainText("Its other settings were not saved");
  await expect(tip).not.toContainText("90%"); // never passes today's settings off as the trade's own

  await page.getByRole("button", { name: /^Filters/ }).click();
  const filters = page.getByRole("dialog", { name: "Performance filters" });
  await filters.getByLabel("Last 7 days").check();
  await page.mouse.click(5, 450);
  await expect(filters.getByLabel("Last 7 days")).toBeChecked();
  await filters.getByRole("button", { name: "Close filters" }).click();
  await expect(filters).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await expect(palette).toBeVisible();
  await page.mouse.click(5, 450);
  await expect(palette).toBeVisible();
  await palette.getByRole("button", { name: "Close command palette" }).click();
  await expect(palette).toHaveCount(0);
  await ctx.close();
});
