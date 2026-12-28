import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { areAllFromGithub, findTestRepository, submitWorkflow, toContractKeys } from "../lib/github.mjs";

const jwk = (kid, n) => ({ kty: "RSA", kid, n, e: "AQAB" });

test("a job with one key that is not from GitHub is not official", () => {
  const official = toContractKeys({ keys: [jwk("a", "AAEC"), jwk("b", "AwQF")] });
  const [copied] = toContractKeys({ keys: [jwk("a", "AAEC")] });
  const [sameNameOtherKey] = toContractKeys({ keys: [jwk("a", "BgcI")] });
  assert.equal(areAllFromGithub([copied], official), true);
  assert.equal(areAllFromGithub([copied, sameNameOtherKey], official), false);
  assert.equal(areAllFromGithub([], official), false);
});

test("refuses a repository name that would change the address of the request", async () => {
  for (const name of ["work", "a/b/c", "../user", "user/..", "a/b?x=1"]) {
    await assert.rejects(findTestRepository(name, "ab".repeat(20)), /owner\/name/);
  }
});

test("the submit file gives accept.yml every input that it requires", async () => {
  const accept = await readFile(new URL("../template/.github/workflows/accept.yml", import.meta.url), "utf8");
  const inputs = [...accept.matchAll(/^ {6}([\w-]+): \{ type: string, required: true \}/gm)].map(([, name]) => name);
  const testCommit = "ab".repeat(20);
  const submit = submitWorkflow({ repository: "dev/work", testCommit, contract: "C1", jobId: 7n });
  assert.equal(inputs.length, 3);
  for (const name of inputs) assert.match(submit, new RegExp(`^ {6}${name}: \\S`, "m"));
  assert.match(submit, new RegExp(`uses: dev/work/.github/workflows/accept.yml@${testCommit}\n`));
});
