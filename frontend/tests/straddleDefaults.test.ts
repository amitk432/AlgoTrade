import assert from "node:assert/strict";
import { test } from "node:test";
import { BTC_ASSET, XAUT_ASSET, DEFAULT_BACKTEST_CAPITAL_USD, defaultLots } from "../src/components/backtesting/straddleAsset.ts";

test("new option backtests and algos use asset-specific sizing", () => {
  assert.equal(defaultLots(BTC_ASSET.code), 100);
  assert.equal(defaultLots(XAUT_ASSET.code), 1000);
  assert.equal(DEFAULT_BACKTEST_CAPITAL_USD, 1000);
});
