// The agreed tests. They start the developer's program and only look at what it prints.
// Do not import the developer's code here: imported code could end the test early with "success".

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const work = realpathSync(process.env.WORK_DIR);

function slugify(title) {
  // The program may read its own files and nothing else.
  const limits = ["--permission", `--allow-fs-read=${work}`];
  const program = join(work, "src", "slugify.mjs");
  const options = { encoding: "utf8", timeout: 10_000, env: {} };
  return execFileSync(process.execPath, [...limits, program, title], options).trim();
}

// Parts for random titles.
const LETTERS = [..."abcdefghijklmnopqrstuvwxyz0123456789"];
const SEPARATORS = [" ", "  ", ", ", "! ", " - ", ": ", " / ", "..."];
const pick = (list) => list[randomInt(list.length)];
const randomWord = () => Array.from({ length: randomInt(1, 9) }, () => pick(LETTERS)).join("");
const randomCase = (word) => [...word].map((letter) => (randomInt(2) ? letter.toUpperCase() : letter)).join("");

test("joins words with dashes", () => {
  assert.equal(slugify("Hello World"), "hello-world");
});

test("removes punctuation", () => {
  assert.equal(slugify("Ready, set, go!"), "ready-set-go");
});

test("leaves no dashes at the ends", () => {
  assert.equal(slugify("  --Hi there--  "), "hi-there");
});

// Everyone can read the examples above, so a program could know only those answers by heart.
// These titles are new every time. They are built from the answer, so the solution is not in here.
test("works for titles that nobody knows in advance", () => {
  for (let count = 0; count < 10; count++) {
    const words = Array.from({ length: randomInt(2, 6) }, randomWord);
    const title = words.map((word) => randomCase(word) + pick(SEPARATORS)).join("");
    assert.equal(slugify(title), words.join("-"), `Failed for the title ${JSON.stringify(title)}`);
  }
});
