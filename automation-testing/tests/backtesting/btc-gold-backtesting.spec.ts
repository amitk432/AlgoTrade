import { expect, test } from "../../src/fixtures/tradingFixture";
import { expectTableHeaderTheme } from "../../src/assertions/tableHeaders";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { BacktestingPage } from "../../src/pages/backtestingPage";

test.describe("Unified BTC & Gold Backtesting, Trade Process Replay & Parameter Parity", () => {
  test(
    "TC-BT-UI-001 | Unified Backtesting switches between BTC Options, Gold Options & Gold Futures cleanly",
    tagCase({
      tcId: "TC-BT-UI-001",
      reqId: "FR-3.1",
      module: "Backtesting",
      priority: "P0",
      suites: ["backtesting", "ui", "regression"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "bt-ui");
      const trader = await bootstrapVerifiedTrader(stack, "btui");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      const bt = new BacktestingPage(page);
      await bt.goto("/backtesting");

      await expect(page.getByRole("tab", { name: "BTC Options" })).toHaveAttribute("aria-selected", "true");
      await expect(bt.heading(/BTC options straddle backtest/i)).toBeVisible();

      await bt.selectAsset("Gold Options");
      await expect(bt.heading(/Gold options straddle backtest/i)).toBeVisible();

      await bt.selectAsset("Futures");
      await expect(bt.heading(/Futures Backtest/)).toBeVisible();

      // Number fields keep what is typed: clearing one must not refill its default, and the defaults themselves are valid.
      const invalid = (form: string) => page.getByRole("form", { name: form }).evaluate((el) =>
        [...(el as HTMLFormElement).elements].filter((f) => f.matches("input[type=number]:invalid")).map((f) => f.id));
      expect(await invalid("Gold futures backtest configuration")).toEqual([]);
      const leverage = page.getByLabel("Leverage (1–20x)");
      await leverage.fill("");
      await expect(leverage).toHaveValue("");
      expect(await invalid("Gold futures backtest configuration")).toEqual(["gold-bt-lev"]);
      await leverage.pressSequentially("15");
      await expect(leverage).toHaveValue("15");
      await page.getByRole("button", { name: "Fibo 50/61.8 MTF" }).click();
      expect(await invalid("Split-entry Fibonacci configuration")).toEqual([]);

      // Removed legacy routes redirect cleanly to Terminal
      await page.goto("/journal", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/$/);

      await bt.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );

  test(
    "TC-GOLD-UI-001 | Gold Options straddle run shows Trade Process 5m modal, Fee/Entry→Exit Premium, & creates Gold Paper Algo",
    tagCase({
      tcId: "TC-GOLD-UI-001",
      reqId: "FR-3.2",
      module: "Backtesting",
      priority: "P0",
      suites: ["backtesting", "algo_trading", "ui"],
    }),
    async ({ createIsolatedStack, browser }) => {
      const stack = await createIsolatedStack({ withWeb: true }, "gold-ui");
      const trader = await bootstrapVerifiedTrader(stack, "gold");

      const ctx = await stack.openUiContext(browser);
      const page = await ctx.newPage();
      await page.addInitScript((tok: string) => localStorage.setItem("auth_token", tok), trader.accessToken);

      const goldStraddleRun = {
        symbol: "XAUT",
        resolution: "5m",
        settlement_ist: "21:30 IST",
        requested_sessions: 3,
        traded_sessions: 2,
        skipped_sessions: 1,
        skipped_dates: [{ date: "2026-12-06", reason: "no_option_candles" }],
        initial_capital_usd: 1000,
        ending_equity_usd: 1018.5,
        capital_return_pct: "1.85",
        gross_pnl_usd: "19.20",
        net_pnl_usd: "18.50",
        gross_pnl_inr: "1632.00",
        net_pnl_inr: "1572.50",
        max_drawdown_usd: "-2.10",
        win_rate_pct: 100,
        wins: 2,
        losses: 0,
        sharpe_ratio: 4.2,
        exit_counts: { scheduled_exit: 2 },
        equity_curve: [
          { date: "2026-12-04", pnl_usd: 9.0, cumulative_pnl_usd: 9.0, equity_usd: 1009.0 },
          { date: "2026-12-05", pnl_usd: 9.5, cumulative_pnl_usd: 18.5, equity_usd: 1018.5 },
        ],
        trades: [
          {
            date: "2026-12-04",
            strike: "3760",
            spot_at_entry: "3759.50",
            spot_at_exit: "3761.00",
            holding_minutes: 360,
            exit_reason: "scheduled_exit",
            ce: {
              symbol: "C-XAUT-3760-041226",
              entry_ist: "2026-12-04T10:00+05:30",
              entry_price: "19.0",
              exit_ist: "2026-12-04T21:15+05:30",
              exit_price: "10.0",
            },
            pe: {
              symbol: "P-XAUT-3760-041226",
              entry_ist: "2026-12-04T10:00+05:30",
              entry_price: "19.0",
              exit_ist: "2026-12-04T21:15+05:30",
              exit_price: "18.5",
            },
            combined_entry_price_usd: "38.00",
            gross_pnl_usd: "9.50",
            costs_usd: "0.50",
            net_pnl_usd: "9.00",
            gross_pnl_inr: "807.50",
            net_pnl_inr: "765.00",
            return_pct: "0.90",
            timeline: [
              { time_ist: "2026-12-04T10:00+05:30", btc_spot: 3759.5, call_price: 19, put_price: 19, combined_premium: 38, pnl_usd: 0, status: "entry" },
              { time_ist: "2026-12-04T21:15+05:30", btc_spot: 3761.0, call_price: 10, put_price: 18.5, combined_premium: 28.5, pnl_usd: 9, status: "scheduled_exit" },
            ],
          },
        ],
      };

      await page.route("**/api/gold/options/straddle-backtest", async (route) => {
        expect(route.request().headers().prefer).toBe("respond-async");
        await route.fulfill({ status:202, json: {job_id:"qa-gold"} });
      });
      let finished = false;
      await page.route("**/api/backtests/jobs/qa-gold", async route => {
        await route.fulfill({json: finished ? {status:"SUCCESS",result:goldStraddleRun} :
          {status:"STARTED",progress:{processed:3,total:4,unit:"sessions"}}});
      });

      const bt = new BacktestingPage(page);
      await bt.goto("/backtesting?asset=gold-options");
      await expect(page.getByRole("definition").filter({ hasText: /\$3,760/ }).first()).toBeVisible();
      await bt.runBacktest();
      await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow","75");
      await expect(page.getByText("3 of 4 sessions")).toBeVisible();
      finished = true;

      await expect(page.getByRole("heading", { name: "Backtest summary" })).toBeVisible();
      await bt.replayModal.expectClosed();
      await page.getByRole("button", { name: "Process" }).click();
      await bt.replayModal.expectOpen();
      const exitRow = bt.replayModal.dialog.getByRole("row", { name: /21:15.*Scheduled exit/ });
      await expect(exitRow.getByRole("cell", { name: /\+\$9\.00/ })).toBeVisible();
      await expectTableHeaderTheme(page);
      await expect(bt.replayModal.dialog.getByRole("button", { name: "Export 5m CSV" })).toBeEnabled();
      await bt.replayModal.closeWithEscape();

      // Switch to Gold Algo tab & save real XAUT strategy to FastAPI backend!
      await page.goto("/algo-trade?asset=gold", { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /^Option chain/ }).click();
      const chain = page.getByRole("dialog", { name: "Gold option chain" });
      await expect(chain.getByRole("table")).toBeVisible();
      if (await chain.locator("tbody tr").count()) await expectTableHeaderTheme(page);
      await page.keyboard.press("Escape");
      await expect(chain).toHaveCount(0);
      await expect(page.getByRole("button", { name: /^Option chain/ })).toBeFocused();
      await page.getByRole("button", { name: /New Gold Options Algo/ }).click();
      await Promise.all([
        page.waitForResponse((res) => res.url().includes("/api/algos") && res.request().method() === "POST"),
        page.getByRole("button", { name: "Save Algo Strategy" }).click(),
      ]);

      await expect.poll(async () => (await trader.client.algo.list()).algos.length).toBe(1);
      const saved = await trader.client.algo.list();
      expect(saved.algos[0].symbol).toBe("XAUT");
      expect(saved.algos[0].lots_per_leg).toBe(1000);

      await bt.expectNoRuntimeErrors();
      await trader.client.raw.dispose();
      await ctx.close();
    },
  );
});
