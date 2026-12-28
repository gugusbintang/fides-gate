// The texts that explain a job to people.

import {
  areAllFromGithub, codeUrl, findRepositoryName, findTestRepository, repositoryUrl, testsUrl,
} from "./github.mjs";
import { STATUS, XLM_TOKEN, findPayment, toXlm, transactionUrl } from "./stellar.mjs";

const PRACTICE_KID = "practice";

export const formatDate = (seconds) =>
  new Date(Number(seconds) * 1000).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "long" });

/** What the client sends to the developer after locking the money. */
export function invitation({ jobId, amount, repository, testCommit, deadline }) {
  return `Send this to the developer:

  I locked ${toXlm(amount)} XLM (test money) for you in fides-gate job ${jobId}.
  Read the tests first: ${testsUrl(repository, testCommit)}
  Deliver before: ${formatDate(deadline)}
  Fork ${repositoryUrl(repository)} and keep the fork public. Then run:
    npm run fides-gate -- show --job ${jobId} --repo ${repository}
    npm run fides-gate -- accept --job ${jobId} --repo your-name/your-fork`;
}

export function describeJob(jobId, job, githubKeys) {
  return `Job ${jobId}: ${STATUS[job.status]}
  Payment      ${toXlm(job.amount)} ${job.token === XLM_TOKEN ? "XLM" : `units of the UNKNOWN token ${job.token}`}
  Client       ${job.client}
  Developer    ${job.developer}
  Test commit  ${commitOf(job)}
  Deadline     ${formatDate(job.deadline)}
  Refund from  ${formatDate(job.deadline + job.grace_period)}
  GitHub keys  ${describeKeys(job.keys, githubKeys)}`;
}

export function describeKeys(jobKeys, githubKeys) {
  if (areAllFromGithub(jobKeys, githubKeys)) return "match the official list";
  // Anyone can call a false key "practice", so this stays a warning.
  if (usesPracticeKey(jobKeys)) {
    return "This job uses the practice key of the demo, not GitHub. Do not accept it for real work.";
  }
  return "DO NOT MATCH the official list. Do not accept this job.";
}

const usesPracticeKey = (jobKeys) => jobKeys.some((key) => Buffer.from(key.kid).toString() === PRACTICE_KID);

/** Where to see the tests, or the payment and the code. `repository` is what the user typed. */
export async function describeLinks(jobId, job, repository) {
  const describe = { Funded: fundedLinks, Active: activeLinks, Paid: paidLinks }[STATUS[job.status]];
  return describe ? describe(jobId, job, repository) : "";
}

async function fundedLinks(jobId, job, repository) {
  if (!repository) return "  Ask the client for the repository, then add --repo owner/name to see the tests.";
  const { name } = await findTestRepository(repository, commitOf(job));
  return `  Tests        ${testsUrl(name, commitOf(job))}`;
}

async function activeLinks(jobId, job) {
  if (usesPracticeKey(job.keys)) return "";
  const name = await findRepositoryName(job.work_repository_id);
  return `  Tests        ${name ? testsUrl(name, commitOf(job)) : "The repository of the developer is no longer public."}`;
}

async function paidLinks(jobId, job) {
  const payment = await findPayment(jobId, job.accepted_at);
  if (!payment) return "  Paid here    The link is no longer available. Stellar keeps it for 7 days.";
  const paidHere = `  Paid here    ${transactionUrl(payment.hash)}`;
  // The demo makes up its repository, so a link would lead to the code of a stranger.
  if (usesPracticeKey(job.keys)) return paidHere;
  const name = await findRepositoryName(job.work_repository_id);
  return `${paidHere}
  Paid for     ${name ? codeUrl(name, payment.workCommit) : `commit ${payment.workCommit}, in a repository that is no longer public`}`;
}

export const commitOf = (job) => Buffer.from(job.test_commit).toString("hex");
