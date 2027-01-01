// The numbers in the comments are the acceptance criteria of the product spec, version 2.
// M3 is the part of version 3 that tries the tests before the money is locked.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { invitation } from "../lib/messages.mjs";
import {
  REPOSITORY, TEST_COMMIT, changedTemplate, testsPage, windowsTemplate, workflow, workflowPage,
} from "./fake-network.mjs";

const CLI = fileURLToPath(new URL("../scripts/cli.mjs", import.meta.url));
const FAKE_NETWORK = new URL("./fake-network.mjs", import.meta.url).href;

const TEMPLATE = fileURLToPath(new URL("../template", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "create-test-"));
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 5 }));

/** Makes a repository on this computer that Git uses in place of the one on GitHub. */
function localRepository(name, testFile) {
  const server = join(folder, name);
  const repository = join(server, REPOSITORY);
  mkdirSync(repository, { recursive: true });
  cpSync(TEMPLATE, repository, { recursive: true });
  if (testFile) writeFileSync(join(repository, "acceptance", "slugify.test.mjs"), testFile);
  const git = (...args) => execFileSync("git", ["-C", repository, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", stdio: "pipe" });
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "tests");
  return { server: `${pathToFileURL(server)}/`, commit: git("rev-parse", "HEAD").trim() };
}

const templateRepository = localRepository("template");

/** Runs `create` with GitHub replaced. Returns its error text, and whether it went on to Stellar. */
function create({ repo = REPOSITORY, file = "src/slugify.mjs", local = templateRepository, commit = local.commit, github = {} }) {
  const terms = ["--developer", Keypair.random().publicKey(), "--amount", "10", "--commit", commit, "--days", "7"];
  const args = ["--import", FAKE_NETWORK, CLI, "create", ...terms, ...(repo ? ["--repo", repo] : []), ...(file ? ["--file", file] : [])];
  // Each run gets its own folder for temporary files, to see what stays behind.
  const temporary = mkdtempSync(join(folder, "tmp-"));
  const env = {
    ...process.env, TMPDIR: temporary, TEMP: temporary, TMP: temporary,
    FIDES_GATE_SECRET: Keypair.random().secret(), GITHUB_CHANGES: JSON.stringify(github), GITHUB_COMMIT: local.commit,
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${local.server}.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/",
  };
  return new Promise((resolve) => {
    execFile(process.execPath, args, { env, cwd: folder }, (error, stdout, stderr) => resolve({
      failed: Boolean(error), text: stderr, reachedStellar: /CALLED .*stellar/.test(stderr), leftBehind: readdirSync(temporary),
    }));
  });
}

const refusals = [
  // 16
  ["a commit that does not exist", { commit: "1".repeat(40) }, /no .*accept\.yml at commit 1{40}/],
  // 17
  ["a missing --repo", { repo: "" }, /--repo is missing/],
  // M3
  ["a missing --file", { file: "" }, /--file is missing/],
  ["a --file outside the repository", { file: "src/../../other.mjs" }, /inside the repository/],
  ["an absolute --file", { file: "C:\\other.mjs" }, /inside the repository/],
  ["a repository that does not exist", { repo: "client/other" }, /does not exist or is not public/],
  ["a private repository", { github: { [`/repos/${REPOSITORY}`]: { id: 7, full_name: REPOSITORY, private: true } } }, /not public/],
  // 18
  ["a commit without a tests folder", { github: { [testsPage(templateRepository.commit)]: 404 } }, /has no tests at commit/],
  ["a tests folder without tests", { github: { [testsPage(templateRepository.commit)]: [{ type: "file", name: "notes.md" }] } }, /has no tests at commit/],
  // 19
  ["a changed accept.yml", { github: { [workflowPage(templateRepository.commit)]: workflow(changedTemplate) } }, /was changed/],
  // 21
  ["an answer 403 from GitHub", { github: { [workflowPage(templateRepository.commit)]: 403 } }, /60 requests per hour.*Try again later/],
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

// M3
const IMPORTS_THE_WORK = `import assert from "node:assert/strict";
import { test } from "node:test";
const { slugify } = await import("file://" + process.env.WORK_DIR.replaceAll("\\\\", "/").replace(/^(?!\\/)/, "/") + "/src/slugify.mjs");
test("joins words", () => assert.equal(slugify("Hello World"), "hello-world"));
`;
const CHECKS_NOTHING = 'import { test } from "node:test";\ntest("is always fine", () => {});\n';

for (const [name, testFile] of [["import the work", IMPORTS_THE_WORK], ["check nothing", CHECKS_NOTHING]]) {
  test(`create refuses tests that ${name}, and cleans up`, async () => {
    const result = await create({ local: localRepository(name.replaceAll(" ", "-"), testFile) });
    assert.equal(result.failed, true);
    assert.match(result.text, /These tests pass for a program that does nothing\..*No money was locked\./);
    assert.equal(result.reachedStellar, false);
    assert.deepEqual(result.leftBehind, []);
  });
}

test("tests cannot read the secret key of the client", async () => {
  const passesWithoutKey = 'import assert from "node:assert/strict";\nassert.equal(process.env.FIDES_GATE_SECRET, undefined);\n';
  const result = await create({ local: localRepository("secret", passesWithoutKey) });
  assert.match(result.text, /pass for a program that does nothing/);
});

test("create cleans up when the download fails", async () => {
  const result = await create({ local: { ...templateRepository, server: `${templateRepository.server}missing/` } });
  assert.match(result.text, /Could not download the tests.*No money was locked/s);
  assert.equal(result.reachedStellar, false);
  assert.deepEqual(result.leftBehind, []);
});

// 20, the part before the money is locked
test("create goes on to Stellar when the repository is right", async () => {
  const result = await create({});
  assert.equal(result.reachedStellar, true);
  assert.deepEqual(result.leftBehind, []);
  const withWindowsLines = { [workflowPage(templateRepository.commit)]: workflow(windowsTemplate) };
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
