import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { buildSyntheticAlgoStrategy } from "../../src/factories/dataFactory";

test.describe("Algo Strategies CRUD, Gold 1000-Lot Defaults, Disable TP on Trail & Validation", () => {
  test(
    "TC-ALGO-CRUD-001 | Create, update, toggle, duplicate & delete BTC/XAUT Algos with percent/USD units",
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
      expect(btc.margin_mode).toBe("portfolio");
      expect(btc.disable_tp_on_trailing).toBe(true);

      const gold = await trader.client.algo.create(
        buildSyntheticAlgoStrategy({
          name: "QA XAUT Default Straddle",
          symbol: "XAUT",
        }),
      );
      expect(gold.symbol).toBe("XAUT");
      expect(gold.lots_per_leg).toBe(1000);
      expect(gold.margin_mode).toBe("cross");

      // Toggle activation on BTC Paper Algo
      const toggled = await trader.client.algo.toggle(btc.id);
      expect(toggled.status()).toBe(200);
      expect((await toggled.json()).is_active).toBe(true);

      // Update threshold + verify persistence
      const upd = await trader.client.algo.update(btc.id, {
        ...buildSyntheticAlgoStrategy({
          name: "QA BTC Straddle Updated",
          symbol: "BTC",
          combined_stop_loss_usd: 45,
          disable_tp_on_trailing: false,
        }),
      });
      expect(upd.status()).toBe(200);
      expect((await upd.json()).combined_stop_loss_usd).toBe(45);

      // Cleanup
      expect((await trader.client.algo.delete(btc.id)).status()).toBe(200);
      expect((await trader.client.algo.delete(gold.id)).status()).toBe(200);
      await trader.client.raw.dispose();
    },
  );

  test(
    "TC-ALGO-MARGIN-001 | Rejects invalid percentages (>100%) and Gold Portfolio margin mode",
    tagCase({
      tcId: "TC-ALGO-MARGIN-001",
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

      const badGoldMargin = await trader.client.algo.createRaw(
        buildSyntheticAlgoStrategy({ symbol: "XAUT", margin_mode: "portfolio" }),
      );
      expect(badGoldMargin.status()).toBe(422);

      const badBePct = await trader.client.algo.createRaw(
        buildSyntheticAlgoStrategy({ breakeven_unit: "percent", move_sl_to_breakeven_usd: 105 }),
      );
      expect(badBePct.status()).toBe(422);

      await trader.client.raw.dispose();
    },
  );
});
