// Stand-ins for GitHub, so that the demo works without a GitHub account.

import { execFile } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { fileURLToPath } from "node:url";

const TEMPLATE = fileURLToPath(new URL("../template", import.meta.url));
const EXAMPLES = fileURLToPath(new URL("../examples", import.meta.url));

/** Runs the agreed tests on one of the example solutions. Returns true when they pass. */
export function passesTests(example) {
  const options = { cwd: TEMPLATE, env: { ...process.env, WORK_DIR: `${EXAMPLES}/${example}` } };
  // Without this, Node thinks these tests belong to the tests of fides-gate itself.
  delete options.env.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    execFile(process.execPath, ["--test", "acceptance/*.test.mjs"], options, (error) => resolve(!error));
  });
}

/** Signs tokens like GitHub does, with a new key that only this run of the demo knows. */
export function createPracticeSigner() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    key: {
      kid: Buffer.from("practice"),
      modulus: Buffer.from(publicKey.export({ format: "jwk" }).n, "base64url"),
    },
    issue({ contract, jobId, testCommit, workCommit, repositoryId, now }) {
      const signed = [
        encode({ alg: "RS256", kid: "practice", typ: "JWT" }),
        encode({
          iss: "https://token.actions.githubusercontent.com",
          aud: `fides-gate:v1:${contract}:${jobId}:${testCommit}:${workCommit}`,
          sha: workCommit,
          job_workflow_sha: testCommit,
          job_workflow_ref: `practice/work/.github/workflows/accept.yml@${testCommit}`,
          repository_id: String(repositoryId),
          repository_visibility: "public",
          runner_environment: "github-hosted",
          iat: now,
          exp: now + 300,
        }),
      ].join(".");
      return `${signed}.${sign("sha256", Buffer.from(signed), privateKey).toString("base64url")}`;
    },
  };
}
