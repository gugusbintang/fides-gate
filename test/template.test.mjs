import assert from "node:assert/strict";
import { test } from "node:test";
import { passesTests } from "../lib/practice.mjs";

test("the agreed tests accept only a correct solution", async () => {
  assert.equal(await passesTests("work-correct"), true);
  assert.equal(await passesTests("work-wrong"), false);
});

test("a program that stops early or brings its own tests does not pass", async () => {
  assert.equal(await passesTests("work-cheating"), false);
});
