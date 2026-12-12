// Run: node --test tests/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLike, parse } from "../src/motion/countText.ts";

test("a figure round-trips through parse + formatLike unchanged", () => {
  for (const text of ["$1,234.56", "-$37.44", "62.5%", "0 / 3 Active", "+$0.08", "12"]) {
    const p = parse(text);
    assert.ok(p, text);
    assert.equal(formatLike(p, p.value), text);
  }
});

test("masked or non-numeric text is never animated", () => {
  assert.equal(parse("••••"), null);
  assert.equal(parse("—"), null);
});

test("sign lives in the prefix so a sign flip can be detected", () => {
  assert.equal(parse("-$3.25")?.pre, "-$");
  assert.equal(parse("$5.00")?.pre, "$");
});
