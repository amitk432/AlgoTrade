import assert from "node:assert/strict";
import { test } from "node:test";
import { groupTrades, type TradeRow } from "../src/utils/tradeGroups.ts";

let id = 0;
const row = (symbol: string, time: string, extra: Partial<TradeRow> = {}): TradeRow => ({
  id: ++id, symbol, time: `2026-12-25T${time}+05:30`, side: "buy", source: "api", state: "closed",
  size: 300, price: 10, cashflow: -3, gross: 5, fees: 0.5, net: 4.5, ...extra,
});
const shape = (rows: TradeRow[]) => groupTrades(rows).map((g) => [g.kind, g.symbol, g.legs.length]);

test("a call and put sent together become one straddle with combined figures", () => {
  const [g, ...rest] = groupTrades([row("P-BTC-50200-251226", "17:01:52", { size: 370, net: -92.25 }), row("C-BTC-50200-251226", "17:01:52", { size: 430, net: 44.95 })]);
  assert.equal(rest.length, 0);
  assert.deepEqual([g.kind, g.symbol, g.sizeLabel, g.price, g.gross, g.fees], ["Straddle", "BTC-50200-251226", "430 / 370", 20, 10, 1]);
  assert.ok(Math.abs(g.net! - -47.3) < 1e-9);
});

test("different strikes are a strangle, and a same-strike partner wins", () => {
  assert.deepEqual(shape([row("C-BTC-51000-251226", "10:00:00"), row("P-BTC-49000-251226", "10:00:05")]), [["Strangle", "BTC-49000/51000-251226", 2]]);
  assert.deepEqual(shape([row("C-BTC-50000-251226", "10:00:00"), row("P-BTC-49000-251226", "10:00:00"), row("P-BTC-50000-251226", "10:00:20")]),
    [["Straddle", "BTC-50000-251226", 2], [null, "P-BTC-49000-251226", 1]]);
});

test("entry and exit, other expiries, distant orders, futures and cancelled legs stay apart", () => {
  const call = () => row("C-BTC-50000-251226", "10:00:00");
  for (const other of [
    row("P-BTC-50000-251226", "10:00:00", { side: "sell" }), row("P-BTC-50000-261226", "10:00:00"), row("P-BTC-50000-251226", "10:02:00"),
    row("BTCUSD", "10:00:00"), row("C-BTC-50000-251226", "10:00:00"), row("P-BTC-50000-251226", "10:00:00", { state: "cancelled" }),
  ]) assert.deepEqual(groupTrades([call(), other]).map((g) => g.kind), [null, null]);
});
