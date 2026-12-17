import { expect, test } from "../../src/fixtures/tradingFixture";
import { AUTOMATION_ROOT, REPO_ROOT } from "../../src/core/environmentGuard";
import { recordOutcome, tagCase } from "../../src/core/testMeta";
import { bootstrapVerifiedTrader } from "../../src/workflows/apiSetupHelper";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function resolvePy(): string {
  const venvPy = path.join(REPO_ROOT, "backend", ".venv", "bin", "python");
  return fs.existsSync(venvPy) ? venvPy : "python3";
}

test.describe("Backtest Matrix (4,032 Scenarios) Schema & Boundary Verification", () => {
  test(
    "TC-MATRIX-001 | 4,032-case backtest matrix reconciles exact weekday, entry/exit & Pydantic classification counts",
    tagCase({
      tcId: "TC-MATRIX-001",
      reqId: "FR-3.3",
      module: "BacktestMatrix",
      priority: "P0",
      suites: ["backtest_matrix", "smoke", "regression"],
    }),
    async () => {
      const script = [
        "import json, sys",
        `sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, "backend"))})`,
        `sys.path.insert(0, ${JSON.stringify(path.join(AUTOMATION_ROOT, "backtest-matrix", "generators"))})`,
        "from generate_matrix import generate_catalog",
        "from app.schemas.backtest_schemas import StraddleSummaryRequest",
        "from pydantic import ValidationError",
        "cases, manifest = generate_catalog()",
        "mismatches = []",
        "for c in cases:",
        "    payload = json.loads(c['payload_json'])",
        "    valid = True",
        "    try:",
        "        StraddleSummaryRequest(**payload)",
        "    except ValidationError:",
        "        valid = False",
        "    if (c['business_validity'] == 'valid') != valid:",
        "        mismatches.append(c['test_case_id'])",
        "print(json.dumps({'counts': manifest['counts'], 'total_cases': len(cases), 'mismatches': mismatches}))",
      ].join("\n");

      const res = spawnSync(resolvePy(), ["-c", script], { encoding: "utf8" });
      expect(res.status, res.stderr).toBe(0);
      const parsed = JSON.parse(res.stdout) as {
        total_cases: number;
        counts: Record<string, number>;
        mismatches: string[];
      };
      expect(parsed.total_cases).toBe(4032);
      expect(parsed.counts.total_raw).toBe(4032);
      expect(parsed.counts.same_day).toBe(1932);
      expect(parsed.counts.equal_time).toBe(168);
      expect(parsed.counts.reverse_time).toBe(1932);
      expect(parsed.counts.valid).toBe(1932);
      expect(parsed.counts.negative).toBe(2100);
      expect(parsed.mismatches).toEqual([]);

      recordOutcome("TC-MATRIX-001", "Reconciled 4,032/4,032 matrix scenarios against production StraddleSummaryRequest");
    },
  );

  test(
    "TC-MATRIX-002 | Boundary exit times 17:29 & 17:30 succeed while 17:31 after expiry is rejected with 422 via HTTP",
    tagCase({
      tcId: "TC-MATRIX-002",
      reqId: "FR-3.3",
      module: "BacktestMatrix",
      priority: "P0",
      suites: ["backtest_matrix", "boundary", "regression"],
    }),
    async ({ createIsolatedStack }) => {
      const stack = await createIsolatedStack({ withWeb: false }, "mtx-bnd");
      const trader = await bootstrapVerifiedTrader(stack, "mtx");

      for (const [exitTime, expectedValid] of [
        ["17:29", true],
        ["17:30", true],
        ["17:31", false],
      ] as const) {
        const res = await trader.client.backtest.enqueueBtcSummary({
          start_date: "2025-11-01",
          end_date: "2025-11-07",
          entry_time: "10:00",
          exit_time: exitTime,
          weekdays: [0],
          lot_size: 100,
        });
        if (expectedValid) {
          expect([200, 202], `exit_time=${exitTime} body=${await res.text()}`).toContain(res.status());
        } else {
          expect(res.status(), `exit_time=${exitTime} body=${await res.text()}`).toBe(422);
        }
      }

      await trader.client.raw.dispose();
    },
  );
});
