import assert from "node:assert/strict";
import { test } from "node:test";
import { toStroops, toXlm } from "../lib/stellar.mjs";

test("converts XLM without rounding", () => {
  assert.equal(toStroops("100"), 1_000_000_000n);
  assert.equal(toStroops("0.0000001"), 1n);
  assert.equal(toStroops("1.5"), 15_000_000n);
  assert.equal(toXlm(15_000_000n), "1.5");
});

test("refuses text that is not an amount", () => {
  for (const text of ["", "-1", "1.00000001", "1e3", "abc", "1,5"]) {
    assert.throws(() => toStroops(text), /not an amount/);
  }
});
