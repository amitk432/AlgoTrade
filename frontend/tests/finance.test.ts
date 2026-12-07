// Run: node --test tests/  (Node >= 23 strips TypeScript types natively)
import assert from "node:assert/strict";
import { test } from "node:test";
import { csvCell } from "../src/utils/csv.ts";
import { formatMoney, optionPointsToUsd } from "../src/utils/finance.ts";

test("formatMoney: signs, zero, null, large values, currencies", () => {
  assert.equal(formatMoney(1234.5), "$1,234.50");
  assert.equal(formatMoney(-1234.5), "−$1,234.50");
  assert.equal(formatMoney(12.3, "USD", 85, true), "+$12.30");
  assert.equal(formatMoney(0, "USD", 85, true), "$0.00");
  assert.equal(formatMoney(-0.004), "$0.00"); // rounds to zero: no negative zero
  assert.equal(formatMoney(null), "—");
  assert.equal(formatMoney(undefined), "—");
  assert.equal(formatMoney(Number.NaN), "—");
  assert.equal(formatMoney(Number.POSITIVE_INFINITY), "—");
  assert.equal(formatMoney(1_234_567.891), "$1,234,567.89");
  assert.equal(formatMoney(1500, "INR", 85), "₹1,27,500.00"); // lakh grouping
  assert.equal(formatMoney(-10, "INR", 85), "−₹850.00");
});

test("optionPointsToUsd: BTC option multiplier", () => {
  assert.equal(optionPointsToUsd(100, 100), 10);
  assert.equal(optionPointsToUsd(0, 100), 0);
});

test("csvCell: mitigates formula injection while keeping valid signed numbers", () => {
  assert.equal(csvCell("=CMD()"), "\"'=CMD()\"");
  assert.equal(csvCell(" +1+1"), "\"' +1+1\"");
  assert.equal(csvCell("-SUM(A1:A2)"), "\"'-SUM(A1:A2)\"");
  assert.equal(csvCell("@HYPERLINK"), "\"'@HYPERLINK\"");
  assert.equal(csvCell("-42.50"), "\"-42.50\"");
  assert.equal(csvCell("+15.25"), "\"+15.25\"");
  assert.equal(csvCell('Say "hi"'), '"Say ""hi"""');
  assert.equal(csvCell(null), '""');
});
