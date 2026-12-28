import assert from "node:assert/strict";
import { test } from "node:test";
import { createPracticeSigner } from "../lib/practice.mjs";
import { readProof, tamper } from "../lib/proof.mjs";

const details = { contract: "C1", jobId: 1n, testCommit: "ab", workCommit: "cd", repositoryId: 1, now: 1 };

test("reads a proof only when one of the keys signed it", () => {
  const signer = createPracticeSigner();
  const proof = signer.issue(details);
  assert.equal(readProof(proof, [signer.key]).sha, "cd");
  assert.equal(readProof(tamper(proof), [signer.key]), null);
  assert.equal(readProof(proof, [createPracticeSigner().key]), null);
  assert.equal(readProof(proof, []), null);
});
