// Shows two jobs on Stellar testnet: one that is paid and one that is refunded.
// The money is test money. The proofs are signed with a practice key instead of the key of GitHub.

import { setTimeout as sleep } from "node:timers/promises";
import { Keypair } from "@stellar/stellar-sdk";
import { createPracticeSigner, passesTests } from "../lib/practice.mjs";
import {
  CONTRACT_ID, STATUS, XLM_TOKEN,
  connect, fund, getJob, networkTime, send, toStroops, toXlm, transactionUrl, xlmBalance,
} from "../lib/stellar.mjs";

const PAYMENT = toStroops("100");
const TEST_COMMIT = "ab".repeat(20);
const WORK_COMMIT = "cd".repeat(20);
const REPOSITORY_ID = 1;

const say = (text) => console.log(`  ${text}`);
const title = (text) => console.log(`\n${text}`);

async function mustRefuse(what, prepare) {
  try {
    await send(prepare);
  } catch (error) {
    return say(`Refused: ${what}. "${error.message}"`);
  }
  throw new Error(`The contract should have refused: ${what}`);
}

console.log("fides-gate demo on Stellar testnet. It takes about two minutes.");
console.log("PRACTICE KEY: this demo signs its own proofs. In a real job, only GitHub can.");

const signer = createPracticeSigner();
const clientKeys = Keypair.random();
const developerKeys = Keypair.random();
await Promise.all([fund(clientKeys), fund(developerKeys)]);
const [client, developer] = await Promise.all([connect(clientKeys), connect(developerKeys)]);

async function startJob({ secondsToDeadline, gracePeriod }) {
  const deadline = BigInt((await networkTime()) + secondsToDeadline);
  const created = await send(() => client.create({
    client: clientKeys.publicKey(),
    developer: developerKeys.publicKey(),
    token: XLM_TOKEN,
    amount: PAYMENT,
    test_commit: Buffer.from(TEST_COMMIT, "hex"),
    deadline,
    grace_period: BigInt(gracePeriod),
    keys: [signer.key],
  }));
  say(`Job ${created.value}: the client locked ${toXlm(PAYMENT)} XLM. ${transactionUrl(created.hash)}`);
  await send(() => developer.accept({ job_id: created.value, work_repository_id: BigInt(REPOSITORY_ID) }));
  say(`Job ${created.value}: the developer accepted the tests.`);
  return created.value;
}

const claim = (jobId, token) => developer.claim({ job_id: jobId, github_token: Buffer.from(token) });
async function issueProof(jobId) {
  // A proof must be newer than the moment the developer accepted.
  const { accepted_at } = await getJob(client, jobId);
  while ((await networkTime()) <= accepted_at) await sleep(1000);
  return signer.issue({
    contract: CONTRACT_ID,
    jobId,
    testCommit: TEST_COMMIT,
    workCommit: WORK_COMMIT,
    repositoryId: REPOSITORY_ID,
    now: await networkTime(),
  });
}

title("1. Two jobs start");
const lateJob = await startJob({ secondsToDeadline: 45, gracePeriod: 15 });
const goodJob = await startJob({ secondsToDeadline: 3600, gracePeriod: 60 });

title(`2. The client tries to back out of job ${goodJob}`);
await mustRefuse("cancelling after the developer accepted", () => client.cancel({ job_id: goodJob }));

title("3. The developer runs the agreed tests");
if (await passesTests("work-wrong")) throw new Error("The wrong solution should fail the tests.");
say("First attempt: the tests failed. No proof, no payment. The developer fixes the code.");
if (!(await passesTests("work-correct"))) throw new Error("The correct solution should pass.");
say("Second attempt: the tests passed, so there is a signed proof.");

title("4. Someone tries to cheat");
const proof = await issueProof(goodJob);
const signatureStart = proof.lastIndexOf(".") + 1;
const otherLetter = proof[signatureStart] === "A" ? "B" : "A";
const changed = proof.slice(0, signatureStart) + otherLetter + proof.slice(signatureStart + 1);
await mustRefuse("a proof with one changed letter", () => claim(goodJob, changed));
const proofForLateJob = await issueProof(lateJob);
await mustRefuse("a proof for another job", () => claim(goodJob, proofForLateJob));

title("5. The real proof arrives");
const before = await xlmBalance(developerKeys);
const paid = await send(() => claim(goodJob, proof));
const received = (await xlmBalance(developerKeys)) - before;
say(`The developer has ${toXlm(received)} XLM more, after the network fee. ${transactionUrl(paid.hash)}`);
await mustRefuse("using the same proof twice", () => claim(goodJob, proof));

title(`6. Nobody delivered job ${lateJob}`);
const { deadline, grace_period } = await getJob(client, lateJob);
const refundTime = Number(deadline + grace_period);
if ((await networkTime()) < refundTime - 5) {
  await mustRefuse("a refund before the time is over", () => client.refund({ job_id: lateJob }));
}
while ((await networkTime()) < refundTime) await sleep(2000);
const refunded = await send(() => client.refund({ job_id: lateJob }));
say(`The client got the ${toXlm(PAYMENT)} XLM back. ${transactionUrl(refunded.hash)}`);

title("Result");
for (const jobId of [goodJob, lateJob]) {
  say(`Job ${jobId}: ${STATUS[(await getJob(client, jobId)).status]}`);
}
