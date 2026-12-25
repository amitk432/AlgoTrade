import { expect, test } from "../../src/fixtures/tradingFixture";
import { expectTableHeaderTheme } from "../../src/assertions/tableHeaders";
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
      const updated = await trader.client.algo.update(
        btc.id,
        buildSyntheticAlgoStrategy({ name: "Updated BTC Straddle", lots_per_leg: 150 }),
      );
      expect(updated.status()).toBe(200);
      expect(await updated.json()).toMatchObject({ name: "Updated BTC Straddle", lots_per_leg: 150 });
      const deleted = await trader.client.algo.delete(btc.id);
      expect(deleted.status()).toBe(204);
      const afterDelete = await trader.client.algo.list();
      expect(afterDelete.algos.some((a) => a.id === btc.id)).toBe(false);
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
  await expect(page.getByTitle(/^(Edit|Delete) Algo Strategy$/)).toHaveCount(2);
  const name = page.getByRole("textbox",{name:"Strategy name",exact:true});
  await name.fill("New BTC");
  await name.press("Enter");
  await expect(page.getByRole("button",{name:"New BTC",exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button",{name:"New BTC",exact:true})).toBeVisible();
  await trader.client.raw.dispose();
  await context.close();
});


test("Total Lots keeps what is typed and cannot be saved below one CE and one PE", async ({browser,createIsolatedStack})=>{
  const stack = await createIsolatedStack({withWeb:true});
  const trader = await bootstrapVerifiedTrader(stack,"lots");
  const context = await stack.openUiContext(browser,{width:1280,height:900});
  const page = await context.newPage();
  await page.addInitScript(token=>localStorage.setItem("auth_token",token),trader.accessToken);
  await page.goto("/algo-trade?asset=btc");
  const create = page.getByRole("button",{name:/New BTC.*Algo/}).first();
  const discard = page.getByRole("alertdialog",{name:/Cancel creating strategy/});
  const nameField = page.getByLabel("Algo Name");
  // Untouched, or changed back: closes at once. Changed: asks first.
  await create.click();
  await expect(nameField).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(nameField).toHaveCount(0);
  await expect(discard).toHaveCount(0);
  await create.click();
  const original = await nameField.inputValue();
  await nameField.fill("Changed");
  await page.keyboard.press("Escape");
  await discard.getByRole("button",{name:"Keep editing"}).click();
  await nameField.fill(original);
  await page.keyboard.press("Escape");
  await expect(nameField).toHaveCount(0);
  await create.click();
  await page.getByRole("checkbox",{name:/Normalize CE\/PE Lots/}).check();
  const total = page.getByLabel("Total Lots (CE + PE)");
  const save = page.getByRole("button",{name:"Save Algo Strategy"});
  await total.fill("");
  await total.pressSequentially("1");
  await expect(total).toHaveValue("1");
  await save.click();
  expect((await trader.client.algo.list()).algos).toHaveLength(0);
  await total.pressSequentially("5");
  await expect(total).toHaveValue("15");
  await save.click();
  await expect.poll(async()=>(await trader.client.algo.list()).algos.map(a=>[a.total_lots,a.normalize_lots_enabled])).toEqual([[15,true]]); // the algo's own option is enough
  await trader.client.raw.dispose();
  await context.close();
});

test("Cycle detail closes only the selected open paper trade", async ({browser,createIsolatedStack})=>{
  const stack = await createIsolatedStack({withWeb:true});
  const trader = await bootstrapVerifiedTrader(stack,"manual-cycle");
  const algo = await trader.client.algo.create(buildSyntheticAlgoStrategy({name:"Manual close BTC",symbol:"BTC"}));
  const context = await stack.openUiContext(browser,{width:1470,height:900});
  const page = await context.newPage();
  await page.addInitScript(token=>localStorage.setItem("auth_token",token),trader.accessToken);
  const cycle = {
    id:123, algo_id:algo.id, algo_name:algo.name, symbol:"BTC", mode:"paper", status:"paper",
    leverage:100, lots_per_leg:100, call_symbol:"C-BTC-50000-311230", put_symbol:"P-BTC-50000-311230",
    entry_time_utc:new Date().toISOString(), exit_time_utc:null, entry_spot_usd:50000, exit_spot_usd:null,
    starting_capital_usd:100, ending_capital_usd:100, capital_return_pct:0,
    entry_combined_premium_usd:100, exit_combined_premium_usd:90, orders:[], gross_pnl_usd:1,
    fees_usd:.2,net_pnl_usd:.8,peak_pnl_usd:1,close_reason:null,
  };
  let closed = false;
  let submissions = 0;
  const currentCycle = () => closed
    ? {...cycle,status:"closed",exit_time_utc:new Date().toISOString(),close_reason:"Manual close requested"}
    : cycle;
  await page.route("**/api/algos", async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({response,json:{...data,cycles:[currentCycle()]}});
  });
  await page.route("**/api/algos/cycles/123/timeline", route => route.fulfill({json:{cycle_id:123,resolution:"1m",bars:[]}}));
  await page.route("**/api/algos/cycles/123/close", route => {
    submissions++;
    closed = true;
    return route.fulfill({json:{algo,cycle:currentCycle(),evaluation:{status:"close_manual",message:"Paper cycle closed"}}});
  });
  await page.goto("/algo-trade?asset=btc");
  await page.getByRole("button",{name:"BTC execution history"}).click();
  await page.getByRole("button",{name:"View",exact:true}).first().click();
  await expectTableHeaderTheme(page);
  const details = page.getByRole("dialog",{name:/Cycle #123/});
  await expect(details.getByRole("button",{name:"Close trade",exact:true})).toBeVisible();
  await details.getByRole("button",{name:"Close trade",exact:true}).click();
  const confirmation = page.getByRole("alertdialog");
  await confirmation.getByRole("button",{name:"Cancel"}).click();
  expect(submissions).toBe(0);
  await details.getByRole("button",{name:"Close trade",exact:true}).click();
  await confirmation.getByRole("button",{name:"Close trade",exact:true}).click();
  await expect.poll(() => submissions).toBe(1);
  await expect(confirmation).toHaveCount(0);
  await expect(details).toBeVisible();
  await expect(details.getByRole("button",{name:"Close trade",exact:true})).toHaveCount(0);
  await trader.client.raw.dispose();
  await context.close();
});
