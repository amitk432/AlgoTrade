import { expect, test } from "../../src/fixtures/tradingFixture";
import { REPO_ROOT } from "../../src/core/environmentGuard";
import { tagCase } from "../../src/core/testMeta";
import {
  decimalOptionFeePerBtc,
  oracleAlgoSlTpUsd,
  oracleOptionExitPrice,
  oracleOptionFeePerBtc,
  oracleOptionUpnlUsd,
  oraclePortfolioMetrics,
  oracleTrailingAndBreakevenFloor,
} from "../../src/oracles/financialOracle";
import { expectCloseFinancial } from "../../src/assertions/tradingAssertions";
import * as fc from "fast-check";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const GOLDEN_FEES = [
  { caseName: "BTC-notional", spot: "90000", premium: "600", rate: "0.0001", expected: "10.62" },
  { caseName: "BTC-premium-cap", spot: "90000", premium: "100", rate: "0.0001", expected: "4.13" },
  { caseName: "XAUT-product-override", spot: "4000", premium: "80", rate: "0.0002", expected: "0.944" },
  { caseName: "missing-spot", spot: "0", premium: "100", rate: "0.0001", expected: "4.13" },
  { caseName: "zero-premium", spot: "90000", premium: "0", rate: "0.0001", expected: "0" },
];

function resolvePy(): string {
  const venvPy = path.join(REPO_ROOT, "backend", ".venv", "bin", "python");
  return fs.existsSync(venvPy) ? venvPy : "python3";
}

test.describe("Financial Oracles, Exact Decimal Option Fees & Property-Based Invariants", () => {
  test(
    "TC-FEE-001 | Golden BTC & XAUT option fee vectors match TS Decimal oracle AND backend finance_math",
    tagCase({
      tcId: "TC-FEE-001",
      reqId: "BR-FEE-01",
      module: "Financial",
      priority: "P0",
      suites: ["financial", "P0"],
    }),
    async () => {
      const pyScript = [
        "import json, sys",
        `sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, "backend"))})`,
        "from app.services.finance_math import option_fee_per_btc",
        `rows = ${JSON.stringify(GOLDEN_FEES)}`,
        "print(json.dumps([option_fee_per_btc(float(r['spot']), float(r['premium']), float(r['rate'])) for r in rows]))",
      ].join("\n");
      const res = spawnSync(resolvePy(), ["-c", pyScript], { encoding: "utf8" });
      expect(res.status, res.stderr).toBe(0);
      const prodFees = JSON.parse(res.stdout) as number[];

      GOLDEN_FEES.forEach((row, idx) => {
        expect(decimalOptionFeePerBtc(row.spot, row.premium, row.rate), row.caseName).toBe(row.expected);
        expectCloseFinancial(prodFees[idx], Number(row.expected), 1e-10, `Prod vs golden ${row.caseName}`);
        expectCloseFinancial(
          oracleOptionFeePerBtc(Number(row.spot), Number(row.premium), Number(row.rate)),
          Number(row.expected),
          1e-10,
          `TS Oracle vs golden ${row.caseName}`,
        );
      });
    },
  );

  test(
    "TC-FEE-002 | Property-based check proves option fees remain non-negative & bounded by 3.5% cap + 18% GST",
    tagCase({
      tcId: "TC-FEE-002",
      reqId: "BR-FEE-01",
      module: "Financial",
      priority: "P0",
      suites: ["financial"],
    }),
    async () => {
      fc.assert(
        fc.property(fc.integer({ min: 0, max: 200_000 }), fc.integer({ min: 0, max: 10_000 }), (spot, premium) => {
          const fee = oracleOptionFeePerBtc(spot, premium);
          const upperBound = premium * 0.0413 + 1e-9;
          expect(fee).toBeGreaterThanOrEqual(0);
          expect(fee).toBeLessThanOrEqual(upperBound);
        }),
        { numRuns: 200 },
      );
    },
  );

  test(
    "TC-UPNL-001 | Option UPNL, best_bid/best_ask exit valuation, combined SL/TP & portfolio metrics hold invariants",
    tagCase({
      tcId: "TC-UPNL-001",
      reqId: "NFR-1",
      module: "Financial",
      priority: "P0",
      suites: ["financial"],
    }),
    async () => {
      expect(oracleOptionExitPrice("short", 200, 180, 192)).toBe(192);
      expect(oracleOptionExitPrice("long", 200, 180, 192)).toBe(180);
      expect(oracleOptionUpnlUsd("short", 100, 198, 192)).toBe(0.6);

      const slProd = oracleAlgoSlTpUsd("percent", 50, [
        { entryPrice: 600, lots: 100 },
        { entryPrice: 400, lots: 100 },
      ]);
      expect(slProd).toBe(50.0);

      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: 20_000 }),
          fc.integer({ min: 0, max: 20_000 }),
          fc.integer({ min: 1, max: 500 }),
          (entry, exit, lots) => {
            const shortPnl = oracleOptionUpnlUsd("short", lots, entry, exit);
            const longPnl = oracleOptionUpnlUsd("long", lots, entry, exit);
            expectCloseFinancial(shortPnl, -longPnl, 1e-4, "Short/long antisymmetry");
          },
        ),
        { numRuns: 100 },
      );

      fc.assert(
        fc.property(fc.array(fc.double({ min: -200, max: 200, noNaN: true }), { minLength: 1, maxLength: 30 }), (pnls) => {
          const m = oraclePortfolioMetrics(pnls, 100);
          expect(m.winRatePct).toBeGreaterThanOrEqual(0);
          expect(m.winRatePct).toBeLessThanOrEqual(100);
          expect(m.maxDrawdownPct).toBeGreaterThanOrEqual(0);
        }),
        { numRuns: 100 },
      );
    },
  );

  test(
    "TC-ORACLE-001 | Trailing floor oracle enforces peak ratchet & disables breakeven once overtaken",
    tagCase({
      tcId: "TC-ORACLE-001",
      reqId: "FR-6.2",
      module: "Financial",
      priority: "P0",
      suites: ["financial", "trading_safety"],
    }),
    async () => {
      let prev: number | null = null;
      for (const [peak, exp] of [
        [10, null],
        [15, 7.5],
        [40, 20],
        [50, 25],
      ] as const) {
        const res = oracleTrailingAndBreakevenFloor({
          trailingEnabled: true,
          trailingActivateUsd: 15,
          trailingOffsetPctOfPeak: 50,
          breakevenEnabled: false,
          breakevenActivateUsd: 0,
          breakevenFloorWithFeeUsd: 0,
          peakGrossPnlUsd: peak,
          prevFloorUsd: prev,
        });
        expect(res.floorUsd).toBe(exp);
        prev = res.floorUsd;
      }
    },
  );
});
