import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { buildSyntheticAlgoStrategy } from "../../src/factories/dataFactory";

test.describe("Algo Strategies CRUD, Gold 1000-Lot Defaults, Disable TP on Trail & Validation", () => {
  test(
    "TC-ALGO-CRUD-001 | Create, toggle, rename and protect BTC/XAUT Algos with percent/USD units",
    tagCase({
      tcId: "TC-ALGO-CRUD-001",
      reqId: "FR-4.1",
      module: "AlgoTrading",
      priority: "P0",
      suites: ["algo_trading", "functional", "regression"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "algo-crud");
      const trader = await bootstrapVerifiedTrader(stack, "algo");

      const btc = await trader.client.algo.create(
        buildSyntheticAlgoStrategy({
          name: "QA BTC Straddle 50% Trail",
          symbol: "BTC",
          disable_tp_on_trailing: true,
        }),
      );
      expect(btc.symbol).toBe("BTC");
      expect(btc.lots_per_leg).toBe(100);
      expect(btc.disable_tp_on_trailing).toBe(true);

      const gold = await trader.client.algo.create(
        buildSyntheticAlgoStrategy({
          name: "QA XAUT Default Straddle",
          symbol: "XAUT",
        }),
      );
      expect(gold.symbol).toBe("XAUT");
      expect(gold.lots_per_leg).toBe(1000);

      // Toggle activation on BTC Paper Algo
      const toggled = await trader.client.algo.toggle(btc.id);
      expect(toggled.status()).toBe(200);
      expect((await toggled.json()).is_active).toBe(true);

      const renamed = await trader.client.algo.rename(btc.id, {name:"  New label  "});
      expect(renamed.status()).toBe(200);
      expect(await renamed.json()).toMatchObject({name:"New label",is_active:true,lots_per_leg:100,disable_tp_on_trailing:true});
      for (const payload of [{name:" "},{name:"New label",lots_per_leg:20}]) {
        expect((await trader.client.algo.rename(btc.id,payload)).status()).toBe(422);
      }
      expect([404,405]).toContain((await trader.client.algo.update(btc.id,buildSyntheticAlgoStrategy({}))).status());
      expect([404,405]).toContain((await trader.client.algo.delete(btc.id)).status());
      await trader.client.raw.dispose();
    },
  );

  test(
    "TC-ALGO-VAL-001 | Rejects invalid percentages (>100%) on take-profit and breakeven thresholds",
    tagCase({
      tcId: "TC-ALGO-VAL-001",
      reqId: "FR-4.2",
      module: "AlgoTrading",
      priority: "P0",
      suites: ["algo_trading", "negative", "trading_safety"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "algo-neg");
      const trader = await bootstrapVerifiedTrader(stack, "algoneg");

      const badTp = await trader.client.algo.createRaw(
        buildSyntheticAlgoStrategy({ combined_take_profit_usd: 120, combined_tp_unit: "percent" }),
      );
      expect(badTp.status()).toBe(422);

      const badBePct = await trader.client.algo.createRaw(
        buildSyntheticAlgoStrategy({ breakeven_unit: "percent", move_sl_to_breakeven_usd: 105 }),
      );
      expect(badBePct.status()).toBe(422);

      await trader.client.raw.dispose();
    },
  );
});

test("Strategy name is edited inline without opening the detail panel", async ({browser,createIsolatedStack})=>{
  const stack = await createIsolatedStack({withWeb:true});
  const trader = await bootstrapVerifiedTrader(stack,"rename");
  await trader.client.algo.create(buildSyntheticAlgoStrategy({name:"Original BTC",symbol:"BTC"}));
  const context = await stack.openUiContext(browser,{width:1280,height:900});
  const page = await context.newPage();
  await page.addInitScript(token=>localStorage.setItem("auth_token",token),trader.accessToken);
  await page.goto("/algo-trade?asset=btc");
  await page.getByRole("button",{name:"Original BTC",exact:true}).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTitle(/^(Edit|Delete) Algo Strategy$/)).toHaveCount(0);
  const name = page.getByRole("textbox",{name:"Strategy name",exact:true});
  await name.fill("New BTC");
  await name.press("Enter");
  await expect(page.getByRole("button",{name:"New BTC",exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button",{name:"New BTC",exact:true})).toBeVisible();
  await trader.client.raw.dispose();
  await context.close();
});
