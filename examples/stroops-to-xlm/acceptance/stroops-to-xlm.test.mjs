// The agreed tests. They start the developer's program and only look at what it prints.
// Do not import the developer's code here: imported code could end the test early with "success".

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const work = realpathSync(process.env.WORK_DIR);

function toXlm(stroops) {
  // The program may read its own files and nothing else.
  const limits = ["--permission", `--allow-fs-read=${work}`];
  const program = join(work, "src", "stroops-to-xlm.mjs");
  const options = { encoding: "utf8", timeout: 10_000, env: {} };
  return execFileSync(process.execPath, [...limits, program, String(stroops)], options).trim();
}

test("converts small amounts", () => {
  assert.equal(toXlm(0), "0");
  assert.equal(toXlm(1), "0.0000001");
  assert.equal(toXlm(15_000_000), "1.5");
  assert.equal(toXlm(10_000_000_000), "1000");
});

test("does not round large amounts", () => {
  assert.equal(toXlm("9007199254740993"), "900719925.4740993");
  assert.equal(toXlm("9223372036854775807"), "922337203685.4775807");
});

// Amounts that are new every time, from 1 to 8 bytes long. Changed back, each must be the same.
test("loses nothing for amounts that nobody knows in advance", () => {
  for (let bytes = 1; bytes <= 8; bytes++) {
    const stroops = BigInt(`0x${randomBytes(bytes).toString("hex")}`) >> 1n;
    const xlm = toXlm(stroops);
    assert.match(xlm, /^\d+(\.\d{1,7})?$/, `Failed for ${stroops} stroops`);
    const [whole, fraction = ""] = xlm.split(".");
    assert.equal(BigInt(whole + fraction.padEnd(7, "0")), stroops, `Failed for ${stroops} stroops`);
  }
});
