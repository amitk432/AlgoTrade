import { expect, test } from "../../src/fixtures/tradingFixture";
import { tagCase } from "../../src/core/testMeta";
import { oracleAlgoSlTpUsd, oracleTrailingAndBreakevenFloor } from "../../src/oracles/financialOracle";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { expectCloseFinancial } from "../../src/assertions/tradingAssertions";

test.describe("Balance Protection, 50% Peak Trailing SL & Fee-Adjusted Breakeven Logic", () => {
  test(
    "TC-PROT-001 | Initial SL calculates from Combined Entry Premium (50% of $600 combined @ 100 lots = $30.00; $60 on $1200)",
    tagCase({
      tcId: "TC-PROT-001",
      reqId: "FR-6.1",
      module: "Protection",
      priority: "P0",
      suites: ["protection", "financial", "trading_safety"],
    }),
    async () => {
      // Combined premium 600 USD = Call 300 + Put 300, 100 lots each -> entry credit = $60.00, 50% SL = $30.00
      const sl100 = oracleAlgoSlTpUsd("percent", 50, [
        { entryPrice: 300, lots: 100 },
        { entryPrice: 300, lots: 100 },
      ]);
      expectCloseFinancial(sl100, 30.0, 1e-4, "50% of 600 combined premium @ 100 lots");

      // Combined premium 1200 USD (Call 600 + Put 600) @ 100 lots -> 50% SL = $60.00
      const slDouble = oracleAlgoSlTpUsd("percent", 50, [
        { entryPrice: 600, lots: 100 },
        { entryPrice: 600, lots: 100 },
      ]);
      expectCloseFinancial(slDouble, 60.0, 1e-4, "50% of 1200 combined premium @ 100 lots");
    },
  );

  test(
    "TC-PROT-002 | Peak 50% Trailing SL ratchets monotonically & disables Breakeven+Fee floor once overtaken",
    tagCase({
      tcId: "TC-PROT-002",
      reqId: "FR-6.2",
      module: "Protection",
      priority: "P0",
      suites: ["protection", "financial", "trading_safety"],
    }),
    async () => {
      // Breakeven fee $3.50 + buffer $1.00 = $4.50 @ $12 gross activation
      // Trailing activation @ $15 gross, 50% offset from peak
      let prevFloor: number | null = null;
      const trace = [
        { peak: 10, expFloor: null, expSuperseded: false },
        { peak: 14, expFloor: 4.5, expSuperseded: false },
        { peak: 20, expFloor: 10.0, expSuperseded: true },
        { peak: 50, expFloor: 25.0, expSuperseded: true },
        // P&L dips after peak $50 -> floor stays locked at $25!
        { peak: 50, expFloor: 25.0, expSuperseded: true },
      ];
      for (const step of trace) {
        const res = oracleTrailingAndBreakevenFloor({
          trailingEnabled: true,
          trailingActivateUsd: 15,
          trailingOffsetPctOfPeak: 50,
          breakevenEnabled: true,
          breakevenActivateUsd: 12,
          breakevenFloorWithFeeUsd: 4.5,
          peakGrossPnlUsd: step.peak,
          prevFloorUsd: prevFloor,
        });
        expect(res.floorUsd).toBe(step.expFloor);
        expect(res.breakevenSuperseded).toBe(step.expSuperseded);
        prevFloor = res.floorUsd;
      }
    },
  );

  test(
    "TC-PROT-003 | Profile Balance Protection persists USD vs Percent Max Combined Loss Limit cleanly",
    tagCase({
      tcId: "TC-PROT-003",
      reqId: "FR-6.3",
      module: "Protection",
      priority: "P1",
      suites: ["protection", "settings", "api"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "prot-api");
      const trader = await bootstrapVerifiedTrader(stack, "prot");
      const saved = await trader.client.profile.setDeltaKey("qaMockDeltaKey001", "qaMockDeltaSecret001");
      expect(saved.status()).toBe(200);
      // The request-scoped transaction may commit just after the save response.
      await expect.poll(async () => (await (await trader.client.profile.get()).json()).delta_configured).toBe(true);

      const putUsd = await trader.client.profile.update({
        balance_protection_enabled: true,
        balance_protection_max_loss_usd: 75,
        balance_protection_max_loss_unit: "usd",
        balance_protection_trailing_enabled: true,
        balance_protection_trail_activation_usd: 20,
        balance_protection_trail_offset_usd: 10,
      });
      expect(putUsd.status()).toBe(200);
      expect((await putUsd.json()).balance_protection_max_loss_unit).toBe("usd");

      const putPct = await trader.client.profile.update({
        balance_protection_max_loss_usd: 15,
        balance_protection_max_loss_unit: "percent",
      });
      expect(putPct.status()).toBe(200);
      expect((await putPct.json()).balance_protection_max_loss_unit).toBe("percent");

      // Automatic 50% SL / TP is off until the user turns it on.
      expect((await (await trader.client.profile.get()).json()).default_sl_tp_enabled).toBe(false);
      const auto = await trader.client.profile.update({ default_sl_tp_enabled: true });
      expect((await auto.json()).default_sl_tp_enabled).toBe(true);

      await trader.client.raw.dispose();
    },
  );
});
