import test from "node:test";
import assert from "node:assert/strict";
import { allPerformance, filterPerformance, rangeError, rangeFor } from "../src/utils/performanceFilters.ts";

const today = "2026-12-20";
const custom = { ...allPerformance, period: "custom" as const, start: today, end: today };
const points = [
  ["2026-12-19T18:29:59Z", 50, "live"],
  ["2026-12-19T18:30:00Z", 7, "live"],
  ["2026-12-20T18:29:59.999Z", -2, "paper"],
  ["2026-12-20T18:30:00Z", 12, "paper"],
].map(([time, pnl, mode]) => ({ time: String(time), pnl_usd: Number(pnl), mode: String(mode), algo_id: 5, status: "closed" }));

test("IST start and end are inclusive, curve rebases at first matching trade", () => {
  assert.deepEqual(filterPerformance(points, "", custom, today).map(p => p.cumulative_pnl_usd), [7, 5]);
  assert.deepEqual(filterPerformance(points, "5", {...custom, mode:"paper", outcome:"losses"}, today).map(p => p.cumulative_pnl_usd), [-2]);
  assert.equal(filterPerformance(points, "3", custom, today).length, 0);
  assert.equal(filterPerformance(points, "", {...custom, mode:"live", outcome:"losses"}, today).length, 0);
});

test("quick dates count IST calendar days and custom dates require a valid range", () => {
  assert.deepEqual(rangeFor({...allPerformance, period:"10d"}, "2027-01-01"), {start:"2026-12-23",end:"2027-01-01"});
  assert.ok(rangeError({...custom, start:"2026-02-30"}, today));
  assert.deepEqual(rangeFor({...allPerformance, period:"7d"}, "2027-01-01"), {start:"2026-12-26",end:"2027-01-01"});
  assert.equal(rangeFor({...allPerformance, period:"month"}, today).start, "2026-12-01");
  assert.equal(rangeError(custom, today), "");
  for (const end of ["", "2026-12-19", "2026-12-21"]) assert.ok(rangeError({...custom, end}, today));
});
