import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { passesTests } from "../lib/agreed-tests.mjs";

const folder = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const passesTemplate = (example) => passesTests(folder("template"), folder(`examples/${example}`));
const STROOPS = folder("examples/stroops-to-xlm");

test("the agreed tests accept only a correct solution", async () => {
  assert.equal(await passesTemplate("work-correct"), true);
  assert.equal(await passesTemplate("work-wrong"), false);
});

test("a program that stops early or brings its own tests does not pass", async () => {
  assert.equal(await passesTemplate("work-cheating"), false);
});

test("a program that knows the examples by heart does not pass", async () => {
  assert.equal(await passesTemplate("work-memorized"), false);
});

test("the stroops example accepts only a solution that does not round", async () => {
  assert.equal(await passesTests(STROOPS, `${STROOPS}/work-correct`), true);
  assert.equal(await passesTests(STROOPS, `${STROOPS}/work-rounding`), false);
});
