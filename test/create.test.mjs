// The numbers in the comments are the acceptance criteria of the product spec, version 2.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { invitation } from "../lib/messages.mjs";
import {
  REPOSITORY, TESTS_PAGE, TEST_COMMIT, WORKFLOW_PAGE, changedTemplate, windowsTemplate, workflow,
} from "./fake-network.mjs";

const CLI = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url));
const FAKE_NETWORK = new URL("./fake-network.mjs", import.meta.url).href;

/** Runs `create` with GitHub replaced. Returns its error text, and whether it went on to Stellar. */
function create({ repo = REPOSITORY, commit = TEST_COMMIT, github = {} }) {
  const terms = ["--developer", Keypair.random().publicKey(), "--amount", "10", "--commit", commit, "--days", "7"];
  const args = ["--import", FAKE_NETWORK, CLI, "create", ...terms, ...(repo ? ["--repo", repo] : [])];
  const env = { ...process.env, FIDES_GATE_SECRET: Keypair.random().secret(), GITHUB_CHANGES: JSON.stringify(github) };
  return new Promise((resolve) => {
    execFile(process.execPath, args, { env, cwd: tmpdir() }, (error, stdout, stderr) =>
      resolve({ failed: Boolean(error), text: stderr, reachedStellar: /CALLED .*stellar/.test(stderr) }));
  });
}

const refusals = [
  // 16
  ["a commit that does not exist", { commit: "1".repeat(40) }, /no .*accept\.yml at commit 1{40}/],
  // 17
  ["a missing --repo", { repo: "" }, /--repo is missing/],
  ["a repository that does not exist", { repo: "client/other" }, /does not exist or is not public/],
  ["a private repository", { github: { [`/repos/${REPOSITORY}`]: { id: 7, full_name: REPOSITORY, private: true } } }, /not public/],
  // 18
  ["a commit without a tests folder", { github: { [TESTS_PAGE]: 404 } }, /has no tests at commit/],
  ["a tests folder without tests", { github: { [TESTS_PAGE]: [{ type: "file", name: "notes.md" }] } }, /has no tests at commit/],
  // 19
  ["a changed accept.yml", { github: { [WORKFLOW_PAGE]: workflow(changedTemplate) } }, /was changed/],
  // 21
  ["an answer 403 from GitHub", { github: { [WORKFLOW_PAGE]: 403 } }, /60 requests per hour.*Try again later/],
  ["an answer 429 from GitHub", { github: { [`/repos/${REPOSITORY}`]: 429 } }, /60 requests per hour.*Try again later/],
];

for (const [name, input, message] of refusals) {
  test(`create refuses ${name} before it contacts Stellar`, async () => {
    const result = await create(input);
    assert.equal(result.failed, true);
    assert.match(result.text, message);
    assert.equal(result.reachedStellar, false);
  });
}

// 20, the part before the money is locked
test("create goes on to Stellar when the repository is right", async () => {
  assert.equal((await create({})).reachedStellar, true);
  const withWindowsLines = { [WORKFLOW_PAGE]: workflow(windowsTemplate) };
  assert.equal((await create({ github: withWindowsLines })).reachedStellar, true);
});

// 20
test("the message for the developer has everything they need", () => {
  const text = invitation({
    jobId: 12n, amount: 1_000_000_000n, repository: REPOSITORY, testCommit: TEST_COMMIT, deadline: 1_800_000_000n,
  });
  for (const part of [
    "I locked 100 XLM (test money) for you in fides-gate job 12.",
    `https://github.com/client/task/tree/${TEST_COMMIT}/acceptance`,
    "Fork https://github.com/client/task and keep the fork public.",
    "show --job 12 --repo client/task",
    "accept --job 12 --repo your-name/your-fork",
  ]) assert.ok(text.includes(part), part);
  assert.match(text, /Deliver before: \d+ January 2027 at \d\d:\d\d:\d\d \S+/);
});
