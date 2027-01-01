// Shows two jobs on Stellar testnet: one that is paid and one that is refunded.
// The money is test money. These proofs are signed with a practice key instead of the key of GitHub.
// At the end it checks an earlier payment that was made with a proof from GitHub itself.

import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { passesTests } from "../lib/agreed-tests.mjs";
import { fetchGithubKeys } from "../lib/github.mjs";
import { createPracticeSigner } from "../lib/practice.mjs";
import { readProof, tamper } from "../lib/proof.mjs";
import {
  CONTRACT_ID, GITHUB_PAYMENT, STATUS, XLM_TOKEN,
  connect, fund, getJob, networkTime, readPaymentProof, send, toStroops, toXlm, transactionUrl, xlmBalance,
} from "../lib/stellar.mjs";

const PAYMENT = toStroops("100");
const TEST_COMMIT = "ab".repeat(20);
const WORK_COMMIT = "cd".repeat(20);
const REPOSITORY_ID = 1;

const folder = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const passes = (example) => passesTests(folder("template"), folder(`examples/${example}`));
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

console.log("Lock the payment for one small task. The contributor gets paid when the agreed tests pass.\n");
console.log("fides-gate demo on Stellar testnet. It takes about two minutes.");
console.log("PRACTICE KEY: steps 1 to 6 sign their own proofs. In a real job, only GitHub can.");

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
if (await passes("work-wrong")) throw new Error("The wrong solution should fail the tests.");
say("First attempt: the tests failed. No proof, no payment. The developer fixes the code.");
if (await passes("work-memorized")) throw new Error("The memorized answers should fail the tests.");
say("Second attempt: a program that only knows the answers of the examples. It failed, because the tests also use random titles.");
if (!(await passes("work-correct"))) throw new Error("The correct solution should pass.");
say("Third attempt: the tests passed, so there is a signed proof.");

title("4. Someone tries to cheat");
const proof = await issueProof(goodJob);
await mustRefuse("a proof with one changed letter", () => claim(goodJob, tamper(proof)));
const proofForLateJob = await issueProof(lateJob);
await mustRefuse("a proof for another job", () => claim(goodJob, proofForLateJob));

title("5. The correct proof arrives");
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

title("7. An earlier job, paid with a certificate from GitHub itself");
const githubProof = await readPaymentProof(GITHUB_PAYMENT.transaction);
const { keys: jobKeys } = await getJob(client, BigInt(GITHUB_PAYMENT.jobId));
const signedByGithub = readProof(githubProof, await fetchGithubKeys());
// GitHub replaces its keys now and then. The job keeps the keys of the day it was created.
const claims = signedByGithub ?? readProof(githubProof, jobKeys);
if (!claims) throw new Error("The recorded proof is not signed by a key of GitHub.");
if (readProof(tamper(githubProof), jobKeys)) throw new Error("A changed proof should not be valid.");
say(`Job ${GITHUB_PAYMENT.jobId} was paid here: ${transactionUrl(GITHUB_PAYMENT.transaction)}`);
say(`GitHub ran the tests here: ${GITHUB_PAYMENT.run}`);
say(`We checked the signature again with ${signedByGithub ? "the keys GitHub publishes today" : "the keys stored in the job"}: valid.`);
say(`It is for ${claims.repository}, commit ${claims.sha.slice(0, 7)}. With one letter changed: not valid.`);

title("Result");
for (const jobId of [goodJob, lateJob]) {
  say(`Job ${jobId}: ${STATUS[(await getJob(client, jobId)).status]}`);
}
