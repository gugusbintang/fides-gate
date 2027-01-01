import assert from "node:assert/strict";
import { test } from "node:test";
import { toStroops, toXlm } from "../lib/stellar.mjs";

test("converts XLM without rounding", () => {
  assert.equal(toStroops("100"), 1_000_000_000n);
  assert.equal(toStroops("0.0000001"), 1n);
  assert.equal(toStroops("1.5"), 15_000_000n);
  assert.equal(toXlm(15_000_000n), "1.5");
  assert.equal(toXlm(10_000_000_000n), "1,000");
  assert.equal(toXlm(0n), "0");
  assert.equal(toXlm(1n), "0.0000001");
  assert.equal(toXlm(9_007_199_254_740_993n), "900,719,925.4740993");
  assert.equal(toXlm(9_223_372_036_854_775_807n), "922,337,203,685.4775807");
});

test("refuses text that is not an amount", () => {
  for (const text of ["", "-1", "1.00000001", "1e3", "abc", "1,5"]) {
    assert.throws(() => toStroops(text), /not an amount/);
  }
});
