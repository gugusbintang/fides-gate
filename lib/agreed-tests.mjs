// Runs the agreed tests on this computer, with the same command as accept.yml.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { repositoryUrl } from "./github.mjs";

const run = promisify(execFile);
const MINUTE = 60_000;
const DOES_NOTHING = "process.exit(0);\n";

/** Returns true when the tests in `testsFolder/acceptance` pass for the program in `workFolder`. */
export async function passesTests(testsFolder, workFolder) {
  const env = { ...process.env, WORK_DIR: workFolder };
  // Tests are code. They do not need the secret key of the person who runs them.
  delete env.FIDES_GATE_SECRET;
  // Without this, Node thinks these tests belong to the tests of fides-gate itself.
  delete env.NODE_TEST_CONTEXT;
  const options = { cwd: testsFolder, env, timeout: 2 * MINUTE, maxBuffer: Infinity };
  return run(process.execPath, ["--test", "acceptance/*.test.mjs"], options).then(() => true, () => false);
}

/**
 * Refuses tests that pass for a program that does nothing. This finds two known tricks, not all.
 * It runs the code in the repository, so use it only for a repository of the user.
 */
export async function refuseEasyTests({ repository, testCommit, file }) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "fides-gate-")));
  try {
    const tests = join(folder, "tests");
    await download(repository, testCommit, tests);

    const emptyWork = join(folder, "empty");
    await mkdir(emptyWork);
    const idleWork = join(folder, "idle");
    await mkdir(dirname(join(idleWork, file)), { recursive: true });
    await writeFile(join(idleWork, file), DOES_NOTHING);

    for (const work of [emptyWork, idleWork]) {
      if (await passesTests(tests, work)) {
        throw new Error("These tests pass for a program that does nothing. Start the program in a separate process, as in the template. No money was locked.");
      }
    }
  } finally {
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/** Gets one commit of a public repository, without a login. */
async function download(repository, commit, folder) {
  const git = (...args) => run("git", args, {
    timeout: 2 * MINUTE,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  try {
    await git("init", "--quiet", "--template=", folder);
    await git("-C", folder, "-c", "credential.helper=", "fetch", "--quiet", "--depth=1", repositoryUrl(repository), commit);
    await git("-C", folder, "-c", "core.autocrlf=false", "checkout", "--quiet", "FETCH_HEAD");
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("This step needs Git. Install it from https://git-scm.com and try again. No money was locked.");
    throw new Error(`Could not download the tests from ${repository}. Try again later. No money was locked. (${(error.stderr || error.message).trim()})`);
  }
}
